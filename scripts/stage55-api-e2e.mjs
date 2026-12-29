// Stage 55: API E2E теории и мини-теста (теория + попытки + прогресс + награды + гейтинг).
// Синтетическая БД tutor_flow_theory (миграции 001–023 с нуля), собственный backend на 3109.
// Запуск: DATABASE_URL=postgres://postgres@127.0.0.1:56032/tutor_flow_theory THEORY_BASE=http://127.0.0.1:3109 node scripts/stage55-api-e2e.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import pg from "pg";

const BASE = process.env.THEORY_BASE ?? "http://127.0.0.1:3109";
const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) throw new Error("DATABASE_URL is required");
const credA = JSON.parse(fs.readFileSync(".tmp/stage55-cred.json", "utf8"));
const credB = JSON.parse(fs.readFileSync(".tmp/stage55-cred-b.json", "utf8"));
const suffix = randomUUID().slice(0, 8);

let passed = 0;
const failures = [];
function short(v) {
  let s;
  try { s = JSON.stringify(v); } catch { s = String(v); }
  if (s === undefined) s = "undefined";
  return s.length > 500 ? s.slice(0, 500) + "…" : s;
}
function ok(cond, msg) {
  if (cond) { passed++; console.log(`  ok  ${msg}`); } else { failures.push(msg); console.error(`FAIL  ${msg}`); }
  return Boolean(cond);
}
function eq(actual, expected, msg) {
  let same = true;
  try { assert.deepEqual(actual, expected); } catch { same = false; }
  if (same) { passed++; console.log(`  ok  ${msg}`); } else { failures.push(msg); console.error(`FAIL  ${msg}\n        expected: ${short(expected)}\n        actual:   ${short(actual)}`); }
  return same;
}
function section(name) { console.log(`\n== ${name} ==`); }

async function req(method, path, { cookie, body, key, raw } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined || raw !== undefined) headers["Content-Type"] = "application/json";
  if (key) headers["x-idempotency-key"] = key;
  const res = await fetch(BASE + path, { method, headers, body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  const sc = res.headers.getSetCookie?.()[0] ?? res.headers.get("set-cookie");
  return { status: res.status, body: data, cookie: sc ? sc.split(";")[0] : null };
}
async function api(method, path, opts, expStatus, label, expCode) {
  const r = await req(method, path, opts);
  eq(r.status, expStatus, `${label} → HTTP ${expStatus}`);
  if (expCode) eq(r.body?.error?.code, expCode, `${label} → код ${expCode}`);
  return r;
}
function keysDeep(v, out = []) {
  if (Array.isArray(v)) for (const x of v) keysDeep(x, out);
  else if (v && typeof v === "object") for (const [k, val] of Object.entries(v)) { out.push(k); keysDeep(val, out); }
  return out;
}
function assertNoAnswerKeys(obj, label) {
  const keys = new Set(keysDeep(obj));
  for (const k of ["isCorrect", "correctOptionId", "explanation"]) ok(!keys.has(k), `${label}: в JSON нет ключа «${k}»`);
}

const pool = new pg.Pool({ connectionString: DATABASE_URL });
let teacherA, teacherB;
const T = (cid, nid) => `/api/v1/courses/${cid}/nodes/${nid}/theory`;
const S = (cid, nid) => `/api/v1/me/courses/${cid}/nodes/${nid}/theory`;
const startNode = (cid, nid) => `/api/v1/me/courses/${cid}/nodes/${nid}/start`;
const answerUrl = (cid, nid, aid) => `${S(cid, nid)}/attempts/${aid}/answers`;

const blocks = [
  { id: "b-heading", type: "heading", text: "Основы теории" },
  { id: "b-text", type: "text", text: "Текстовый блок.\r\nВторая строка." },
  { id: "b-callout", type: "callout", title: "Важно", text: "Не забудьте прочитать пример." },
  { id: "b-example", type: "example", title: "Пример", text: "Пример решения задачи." },
  { id: "b-code", type: "code", title: "Код", language: "typescript", code: "const x: number = 1;\nconsole.log(x);" },
];
const sections = [
  { id: "sec-1", title: "Основы", blockIds: ["b-heading", "b-text", "b-callout"] },
  { id: "sec-2", title: "Пример", blockIds: ["b-example"] },
  { id: "sec-3", title: "Практика", blockIds: ["b-code"] },
];
const Q3 = [
  { prompt: "Сколько будет 2+2?", explanation: "2+2=4.", options: [{ text: "3" }, { text: "4", isCorrect: true }, { text: "5" }] },
  { prompt: "Столица Франции?", explanation: "Париж — столица Франции.", options: [{ text: "Париж", isCorrect: true }, { text: "Лион" }, { text: "Марсель" }, { text: "Ницца" }] },
  { prompt: "Что делает console.log?", explanation: "Он выводит значение.", options: [{ text: "Выводит значение в консоль", isCorrect: true }, { text: "Компилирует код" }] },
];
const fullMat = { title: "Основы TypeScript", blocks, sections, questions: Q3, thresholdPercent: 60, requiredForProgression: true, isPublished: true, rewardCoins: 25, rewardXp: 15, expectedRevision: 1 };

async function ledger(studentId) {
  const r = await pool.query("SELECT reward_kind, amount, source_id FROM learning_reward_transactions WHERE student_id=$1 AND source='theory_test' AND reversal_of_id IS NULL ORDER BY reward_kind", [studentId]);
  return r.rows;
}

async function main() {
  section("Подготовка: входы, курсы, узлы, ученики");
  teacherA = (await api("POST", "/api/v1/auth/login", { body: { email: credA.email, password: credA.password } }, 200, "вход преподавателя A")).cookie;
  teacherB = (await api("POST", "/api/v1/auth/login", { body: { email: credB.email, password: credB.password } }, 200, "вход преподавателя B")).cookie;
  ok(Boolean(teacherA) && Boolean(teacherB), "сессионные cookie преподавателей получены");

  const mainCourse = (await api("POST", "/api/v1/courses", { cookie: teacherA, key: `s55-c-${suffix}`, body: { title: `Stage55 основной ${suffix}`, description: "Синтетика" } }, 201, "создан основной курс")).body.course;
  const cid = mainCourse.id;
  async function createNode(teacher, courseId, title, position, prereq = [], kind = "lesson") {
    const r = await api("POST", `/api/v1/courses/${courseId}/nodes`, { cookie: teacher, key: `s55-node-${suffix}-${randomUUID()}`, body: { title, kind, position, requiredLevel: 1, prerequisiteNodeIds: prereq } }, 201, `создан узел «${title}»`);
    return r.body.node;
  }
  const n1 = await createNode(teacherA, cid, "Теория n1", 1);
  const n2 = await createNode(teacherA, cid, "Практика n2", 2, [n1.id]);
  const n3 = await createNode(teacherA, cid, "Черновик n3", 3, [n1.id]); // единственный стартовый узел курса — n1 (правило графа)
  const oldCourse = (await api("POST", "/api/v1/courses", { cookie: teacherA, key: `s55-old-${suffix}`, body: { title: `Stage55 старый курс ${suffix}`, description: "Без материалов" } }, 201, "создан старый курс без материалов")).body.course;
  const o1 = await createNode(teacherA, oldCourse.id, "Старый урок", 1);

  async function createStudent(teacher, name, password) {
    const email = `stage55.${suffix}.${randomUUID().slice(0, 6)}@example.test`;
    const r = await api("POST", "/api/v1/students", { cookie: teacher, body: { name: `${name} ${suffix}`, contacts: "@s55", defaultHourlyRate: 1000, invitationEmail: email } }, 201, `создан ученик ${name}`);
    const token = new URL("http://x" + r.body.invitation.path).searchParams.get("token");
    const join = await api("POST", "/api/v1/auth/accept-invite", { body: { token, password } }, 200, `ученик ${name} принял приглашение`);
    return { id: r.body.student.id, cookie: join.cookie, name: r.body.student.name };
  }
  const s1 = await createStudent(teacherA, "Ученик Один", `Stage55-S1-${randomUUID()}-Pass!1`);
  const s2 = await createStudent(teacherA, "Ученик Два", `Stage55-S2-${randomUUID()}-Pass!1`);
  const s3 = await createStudent(teacherA, "Ученик Три", `Stage55-S3-${randomUUID()}-Pass!1`);

  async function assign(teacher, courseId, studentId, label) {
    const details = (await api("GET", `/api/v1/courses/${courseId}`, { cookie: teacher }, 200, "курс прочитан для назначения")).body;
    await api("PUT", `/api/v1/courses/${courseId}/students/${studentId}`, { cookie: teacher, body: { expectedRevision: details.course.revision } }, 200, label);
  }
  await assign(teacherA, cid, s1.id, "курс main назначен s1");
  await assign(teacherA, cid, s2.id, "курс main назначен s2");
  await assign(teacherA, oldCourse.id, s3.id, "старый курс назначен s3");

  // ------------------------------------------------------------------ teacher material
  section("Материал: первичное создание, значения по умолчанию, серверная валидация");
  let r = await api("GET", T(cid, n1.id), { cookie: teacherA }, 200, "GET материала до создания");
  eq(r.body.material, null, "до создания material=null");
  eq(r.body.courseId, cid, "GET возвращает courseId");
  eq(r.body.nodeId, n1.id, "GET возвращает nodeId");

  const minMat = { blocks: [{ id: "b1", type: "text", text: "Первая версия теории." }], questions: [{ prompt: "Первый вопрос", options: [{ text: "Верно", isCorrect: true }, { text: "Неверно" }] }] };
  r = await api("PUT", T(cid, n1.id), { cookie: teacherA, body: minMat }, 200, "PUT минимального материала");
  let m1 = r.body.material;
  eq(m1.revision, 1, "revision первого материала = 1");
  eq(m1.title, "", "title по умолчанию пустой");
  eq(m1.thresholdPercent, 70, "порог по умолчанию 70");
  eq(m1.passScore, 1, "passScore для 1 вопроса и порога 70 = 1");
  eq(m1.questionCount, 1, "questionCount = 1");
  eq(m1.maxScore, 1, "maxScore = 1");
  eq(m1.requiredForProgression, true, "requiredForProgression по умолчанию true");
  eq(m1.isPublished, true, "isPublished по умолчанию true");
  eq(m1.rewardCoins, 10, "rewardCoins по умолчанию 10");
  eq(m1.rewardXp, 10, "rewardXp по умолчанию 10");
  eq(m1.sections, [{ id: "section-1", title: "Теория", blockIds: ["b1"] }], "sections по умолчанию — один раздел «Теория» со всеми блоками");
  eq(m1.blocks, minMat.blocks, "блоки сохранены");
  eq(m1.questions[0].correctOptionId, m1.questions[0].options.find((o) => o.isCorrect).id, "teacher DTO содержит correctOptionId");
  eq(m1.questions[0].explanation, "", "explanation по умолчанию пустой");
  ok(typeof m1.createdAt === "string" && typeof m1.updatedAt === "string", "createdAt/updatedAt — строки");

  const codeBlock = blocks[4];
  const twoCorrect = Q3.map((q, i) => i === 0 ? { ...q, options: q.options.map((o, j) => j === 0 ? { ...o, isCorrect: true } : o) } : q);
  const zeroCorrect = Q3.map((q, i) => i === 0 ? { ...q, options: q.options.map(({ isCorrect, ...o }) => o) } : q);
  const oneOption = Q3.map((q, i) => i === 0 ? { ...q, options: [{ text: "4", isCorrect: true }] } : q);
  const sevenOptions = Q3.map((q, i) => i === 0 ? { ...q, options: [{ text: "a", isCorrect: true }, { text: "b" }, { text: "c" }, { text: "d" }, { text: "e" }, { text: "f" }, { text: "g" }] } : q);
  const sixQuestions = [...Q3, { ...Q3[0] }, { ...Q3[1] }, { ...Q3[2] }];
  const badCases = [
    ["0 вопросов", { questions: [] }],
    ["6 вопросов", { questions: sixQuestions }],
    ["1 вариант ответа", { questions: oneOption }],
    ["7 вариантов ответа", { questions: sevenOptions }],
    ["два правильных ответа", { questions: twoCorrect }],
    ["ни одного правильного ответа", { questions: zeroCorrect }],
    ["пустой текст вопроса", { questions: Q3.map((q, i) => i === 0 ? { ...q, prompt: "   " } : q) }],
    ["пустой текст варианта", { questions: Q3.map((q, i) => i === 0 ? { ...q, options: q.options.map((o, j) => j === 0 ? { ...o, text: "  " } : o) } : q) }],
    ["слишком длинный explanation", { questions: Q3.map((q, i) => i === 0 ? { ...q, explanation: "x".repeat(5001) } : q) }],
    ["code без language", { blocks: [...blocks.slice(0, 4), { id: "b-code", type: "code", title: "Код", code: "x" }] }],
    ["code с недопустимым language", { blocks: [...blocks.slice(0, 4), { ...codeBlock, language: "bad language" }] }],
    ["code с пустым кодом", { blocks: [...blocks.slice(0, 4), { ...codeBlock, code: "   " }] }],
    ["неизвестный тип блока image", { blocks: [...blocks.slice(0, 4), { id: "b-img", type: "image", url: "https://example.test/x.png" }] }],
    ["лишнее поле в блоке", { blocks: blocks.map((b, i) => i === 1 ? { ...b, src: "x" } : b) }],
    ["слишком длинный заголовок", { title: "x".repeat(201) }],
    ["слишком длинный текст блока", { blocks: blocks.map((b, i) => i === 1 ? { ...b, text: "x".repeat(20001) } : b) }],
    ["дублирующийся id блока", { blocks: blocks.map((b, i) => i === 1 ? { ...b, id: "b-heading" } : b) }],
    ["раздел не покрывает все блоки", { sections: sections.map((s) => s.id === "sec-3" ? { ...s, blockIds: ["b-example"] } : s) }],
    ["раздел ссылается на несуществующий блок", { sections: sections.map((s) => s.id === "sec-3" ? { ...s, blockIds: ["b-code", "b-nope"] } : s) }],
    ["блок в двух разделах", { sections: sections.map((s) => s.id === "sec-3" ? { ...s, blockIds: ["b-code", "b-example"] } : s) }],
    ["порог 0", { thresholdPercent: 0 }],
    ["порог 101", { thresholdPercent: 101 }],
    ["дробный порог", { thresholdPercent: 60.5 }],
    ["отрицательные coins", { rewardCoins: -1 }],
    ["лишнее поле верхнего уровня", { extra: true }],
  ];
  for (const [label, patch] of badCases) {
    await api("PUT", T(cid, n1.id), { cookie: teacherA, body: { ...fullMat, ...patch } }, 400, `валидация: ${label}`, "VALIDATION_ERROR");
  }
  let g = await api("GET", T(cid, n1.id), { cookie: teacherA }, 200, "GET после отклонённых PUT");
  eq(g.body.material.revision, 1, "отклонённые PUT не изменили материал (revision 1)");

  await api("PUT", T(cid, n1.id), { cookie: teacherA, body: { ...fullMat, expectedRevision: 0 } }, 409, "PUT с устаревшим expectedRevision=0", "VERSION_CONFLICT");
  r = await api("PUT", T(cid, n1.id), { cookie: teacherA, body: fullMat }, 200, "PUT полного валидного материала (expectedRevision=1)");
  let mat = r.body.material;
  eq(mat.revision, 2, "revision после обновления = 2");
  eq(mat.title, "Основы TypeScript", "title сохранён");
  eq(mat.thresholdPercent, 60, "thresholdPercent = 60");
  eq(mat.passScore, 2, "passScore = ceil(60*3/100) = 2");
  eq(mat.questionCount, 3, "questionCount = 3");
  eq(mat.maxScore, 3, "maxScore = 3");
  eq(mat.rewardCoins, 25, "rewardCoins = 25");
  eq(mat.rewardXp, 15, "rewardXp = 15");
  eq(mat.requiredForProgression, true, "requiredForProgression = true");
  eq(mat.isPublished, true, "isPublished = true");
  eq(mat.blocks.length, 5, "сохранены 5 блоков всех типов");
  eq(mat.blocks.map((b) => b.type), ["heading", "text", "callout", "example", "code"], "типы блоков сохранены");
  eq(mat.blocks[1].text, "Текстовый блок.\nВторая строка.", "CRLF нормализован в LF, текст сохранён");
  eq(mat.blocks[4].language, "typescript", "язык кода сохранён");
  eq(mat.sections, sections, "разделы сохранены");
  eq(mat.questions.length, 3, "сохранены 3 вопроса");
  eq(mat.questions.map((q) => q.options.length), [3, 4, 2], "количество вариантов 3/4/2");
  eq(mat.questions.map((q) => q.options.filter((o) => o.isCorrect).length), [1, 1, 1], "ровно один правильный в каждом вопросе");
  eq(mat.questions.map((q) => q.position), [1, 2, 3], "позиции вопросов 1..3");
  const Q = mat.questions;
  const correct = (q) => q.options.find((o) => o.isCorrect);
  const wrong = (q) => q.options.find((o) => !o.isCorrect);
  ok(Q.every((q) => q.correctOptionId === correct(q).id), "correctOptionId совпадает с единственным isCorrect");
  ok(new Set(Q.flatMap((q) => q.options.map((o) => o.id))).size === 9, "все id вариантов уникальны");

  await api("PUT", T(cid, n1.id), { cookie: teacherA, body: { ...fullMat, expectedRevision: 1 } }, 409, "PUT с устаревшим expectedRevision=1 после обновления", "VERSION_CONFLICT");
  await api("PUT", T(cid, n1.id), { cookie: teacherA, body: { ...fullMat, expectedRevision: "1" } }, 400, "PUT с expectedRevision не-числом", "VALIDATION_ERROR");
  g = await api("GET", T(cid, n1.id), { cookie: teacherA }, 200, "teacher GET материала");
  eq(g.body.material.revision, 2, "teacher GET возвращает актуальный материал");
  ok(g.body.material.questions.every((q) => typeof q.correctOptionId === "string" && q.options.some((o) => o.isCorrect)), "teacher GET раскрывает правильные ответы");

  section("Права: владелец-преподаватель, чужой преподаватель, ученик, аноним");
  await api("GET", T(cid, n1.id), { cookie: teacherB }, 404, "чужой преподаватель GET → 404", "NOT_FOUND");
  await api("PUT", T(cid, n1.id), { cookie: teacherB, body: { ...minMat, expectedRevision: 2 } }, 404, "чужой преподаватель PUT → 404", "NOT_FOUND");
  let gB = await api("GET", T(cid, n1.id), { cookie: teacherA }, 200, "владелец GET после попытки чужого PUT");
  eq(gB.body.material.revision, 2, "чужой PUT не изменил материал");
  await api("GET", T(cid, n1.id), { cookie: s1.cookie }, 403, "ученик на teacher GET → 403", "FORBIDDEN");
  await api("PUT", T(cid, n1.id), { cookie: s1.cookie, body: minMat }, 403, "ученик на teacher PUT → 403", "FORBIDDEN");
  await api("GET", T(cid, n1.id), {}, 401, "аноним teacher GET → 401", "UNAUTHENTICATED");
  await api("PUT", T(cid, n1.id), { body: minMat }, 401, "аноним teacher PUT → 401", "UNAUTHENTICATED");
  await api("GET", S(cid, n1.id), {}, 401, "аноним student GET → 401", "UNAUTHENTICATED");
  await api("POST", `${S(cid, n1.id)}/attempts`, {}, 401, "аноним start attempt → 401", "UNAUTHENTICATED");
  await api("GET", `${S(cid, n1.id)}/attempts`, {}, 401, "аноним student history → 401", "UNAUTHENTICATED");
  await api("POST", `${S(cid, n1.id)}/progress`, { body: { sectionId: "sec-1" } }, 401, "аноним progress → 401", "UNAUTHENTICATED");
  await api("PATCH", T(cid, n1.id), { cookie: teacherA, body: {} }, 405, "PATCH teacher material → 405", "METHOD_NOT_ALLOWED");
  await api("GET", S(cid, n1.id), { cookie: teacherA }, 403, "преподаватель на student GET → 403", "FORBIDDEN");
  await api("GET", `${S(cid, n1.id)}/attempts`, { cookie: teacherA }, 403, "преподаватель на student history → 403", "FORBIDDEN");
  await api("GET", `${T(cid, n1.id)}/attempts`, { cookie: s1.cookie }, 403, "ученик на teacher history → 403", "FORBIDDEN");
  await api("GET", `${T(cid, n1.id)}/attempts?studentId=${s1.id}`, { cookie: teacherB }, 404, "чужой преподаватель teacher history → 404", "NOT_FOUND");
  await api("GET", T(cid, randomUUID()), { cookie: teacherA }, 404, "несуществующий узел teacher GET → 404", "NOT_FOUND");
  await api("GET", T(randomUUID(), n1.id), { cookie: teacherA }, 404, "несуществующий курс teacher GET → 404", "NOT_FOUND");

  // ------------------------------------------------------------------ student GET before attempts
  section("Ученик: чтение теории до попыток, отсутствие утечки ответов");
  r = await api("GET", S(cid, n1.id), { cookie: s1.cookie }, 200, "s1 GET теории n1");
  let th = r.body;
  eq(th.courseId, cid, "courseId");
  eq(th.nodeId, n1.id, "nodeId");
  eq(th.materialId, mat.id, "materialId");
  eq(th.content.title, "Основы TypeScript", "content.title");
  eq(th.content.blocks.length, 5, "content.blocks — 5 блоков");
  eq(th.content.sections, sections, "content.sections");
  eq(th.questions.map((q) => ({ id: q.id, position: q.position, prompt: q.prompt })), Q.map((q) => ({ id: q.id, position: q.position, prompt: q.prompt })), "questions: id/position/prompt совпадают с материалом");
  eq(th.questions.map((q) => q.options.map((o) => ({ id: o.id, position: o.position, text: o.text }))), Q.map((q) => q.options.map((o) => ({ id: o.id, position: o.position, text: o.text }))), "questions: варианты совпадают с материалом, порядок сохранён");
  assertNoAnswerKeys(th, "student GET до попытки");
  eq(th.activeAttempt, null, "активной попытки нет");
  eq(th.material, { id: mat.id, revision: 2, title: "Основы TypeScript", isPublished: true, requiredForProgression: true, thresholdPercent: 60, passScore: 2, questionCount: 3, maxScore: 3, rewardCoins: 25, rewardXp: 15, canStart: true, updatedAt: th.material.updatedAt }, "material: метаданные и canStart=true");
  eq(th.test, { requiredForProgression: true, isPublished: true, gating: true, passed: false, passedAt: null, attemptsCount: 0, bestScore: null, lastAttempt: null }, "test: начальное состояние");
  eq(th.progress, { studiedSectionIds: [], studiedCount: 0, totalSections: 3, percent: 0, complete: false, sections: sections.map((s) => ({ id: s.id, title: s.title, studied: false, studiedAt: null })) }, "progress: ничего не изучено");
  r = await api("GET", `${S(cid, n1.id)}/attempts`, { cookie: s1.cookie }, 200, "s1 GET своей истории до попыток");
  eq(r.body, { courseId: cid, nodeId: n1.id, materialId: mat.id, attempts: [] }, "история пуста");
  r = await api("GET", `${T(cid, n1.id)}/attempts`, { cookie: teacherA }, 200, "teacher GET истории до попыток");
  eq(r.body, { courseId: cid, nodeId: n1.id, materialId: mat.id, attempts: [] }, "teacher история пуста");

  await api("GET", S(cid, n1.id), { cookie: s3.cookie }, 404, "s3 (курс не назначен) GET теории → 404", "NOT_FOUND");
  await api("GET", `${S(cid, n1.id)}/attempts`, { cookie: s3.cookie }, 404, "s3 история → 404", "NOT_FOUND");
  await api("POST", `${S(cid, n1.id)}/attempts`, { cookie: s3.cookie }, 404, "s3 start → 404", "NOT_FOUND");
  await api("POST", `${S(cid, n1.id)}/progress`, { cookie: s3.cookie, body: { sectionId: "sec-1" } }, 404, "s3 progress → 404", "NOT_FOUND");
  await api("GET", S(oldCourse.id, o1.id), { cookie: s1.cookie }, 404, "s1 чужой (не назначенный) курс → 404", "NOT_FOUND");
  await api("GET", S(cid, o1.id), { cookie: s1.cookie }, 404, "узел другого курса → 404", "NOT_FOUND");

  // ------------------------------------------------------------------ progress
  section("Прогресс изучения теории: отметки разделов/блоков, идемпотентность, валидация");
  r = await api("POST", `${S(cid, n1.id)}/progress`, { cookie: s1.cookie, body: { sectionId: "sec-1" } }, 200, "отметить раздел sec-1");
  eq(r.body.sectionId, "sec-1", "sectionId в ответе");
  eq(r.body.alreadyStudied, false, "первая отметка not alreadyStudied");
  eq(r.body.progress.studiedSectionIds, ["sec-1"], "изучен sec-1");
  eq(r.body.progress.studiedCount, 1, "изучено 1");
  eq(r.body.progress.percent, 33, "percent = round(1*100/3) = 33");
  eq(r.body.progress.complete, false, "complete=false");
  eq(r.body.progress.sections.filter((x) => x.studied).map((x) => x.id), ["sec-1"], "studied-флаги разделов");
  ok(typeof r.body.progress.sections[0].studiedAt === "string", "studiedAt раздела — строка");
  const firstStudiedAt = r.body.progress.sections[0].studiedAt;
  r = await api("POST", `${S(cid, n1.id)}/progress`, { cookie: s1.cookie, body: { sectionId: "sec-1" } }, 200, "повторно отметить sec-1");
  eq(r.body.alreadyStudied, true, "повторная отметка alreadyStudied=true");
  eq(r.body.progress.studiedCount, 1, "повтор не увеличил studiedCount");
  eq(r.body.progress.sections[0].studiedAt, firstStudiedAt, "время изучения не изменилось при повторе");
  r = await api("POST", `${S(cid, n1.id)}/progress`, { cookie: s1.cookie, body: { blockId: "b-code" } }, 200, "отметить блок b-code (раздел sec-3)");
  eq(r.body.sectionId, "sec-3", "блок сопоставлен разделу sec-3");
  eq(r.body.alreadyStudied, false, "раздел sec-3 изучен впервые");
  eq(r.body.progress.studiedSectionIds, ["sec-1", "sec-3"], "изучены sec-1 и sec-3");
  eq(r.body.progress.percent, 67, "percent = round(2*100/3) = 67");
  r = await api("POST", `${S(cid, n1.id)}/progress`, { cookie: s1.cookie, body: { blockId: "b-example" } }, 200, "отметить блок b-example (раздел sec-2)");
  eq(r.body.alreadyStudied, false, "раздел sec-2 изучен впервые");
  eq(r.body.progress.studiedSectionIds, ["sec-1", "sec-2", "sec-3"], "изучены все три раздела");
  eq(r.body.progress.percent, 100, "percent=100");
  eq(r.body.progress.complete, true, "complete=true");
  r = await api("POST", `${S(cid, n1.id)}/progress`, { cookie: s1.cookie, body: { blockId: "b-example" } }, 200, "повторно отметить блок b-example");
  eq(r.body.alreadyStudied, true, "повторная отметка блока alreadyStudied=true");
  eq(r.body.progress.studiedCount, 3, "повтор не создал дублей");
  await api("POST", `${S(cid, n1.id)}/progress`, { cookie: s1.cookie, body: { sectionId: "nope" } }, 404, "несуществующий раздел → 404", "SECTION_NOT_FOUND");
  await api("POST", `${S(cid, n1.id)}/progress`, { cookie: s1.cookie, body: { blockId: "nope" } }, 404, "несуществующий блок → 404", "BLOCK_NOT_FOUND");
  await api("POST", `${S(cid, n1.id)}/progress`, { cookie: s1.cookie, body: { sectionId: "sec-1", extra: 1 } }, 400, "лишнее поле в progress → 400", "VALIDATION_ERROR");
  await api("POST", `${S(cid, n1.id)}/progress`, { cookie: s1.cookie, body: { sectionId: "sec-1", blockId: "b-heading" } }, 400, "sectionId и blockId одновременно → 400", "VALIDATION_ERROR");
  await api("POST", `${S(cid, n1.id)}/progress`, { cookie: s1.cookie, body: {} }, 400, "пустое тело progress → 400", "VALIDATION_ERROR");
  r = await api("GET", S(cid, n1.id), { cookie: s1.cookie }, 200, "s1 GET теории после отметок");
  eq(r.body.progress.studiedSectionIds, ["sec-1", "sec-2", "sec-3"], "GET показывает изученные разделы");
  eq(r.body.progress.complete, true, "GET: complete=true");
  eq(r.body.activeAttempt, null, "отметки прогресса не создают попытку");
  eq((await pool.query("SELECT count(*)::int AS c FROM learning_theory_attempts WHERE student_id=$1", [s1.id])).rows[0].c, 0, "попыток в БД нет");
  eq((await pool.query("SELECT count(*)::int AS c FROM course_node_progress WHERE student_id=$1", [s1.id])).rows[0].c, 0, "прогресс курса не тронут отметками теории");
  await api("GET", S(cid, n1.id), { cookie: s2.cookie }, 200, "s2 GET теории (свой прогресс)");
  r = await req("GET", S(cid, n1.id), { cookie: s2.cookie });
  eq(r.body.progress.studiedSectionIds, [], "прогресс s2 пуст — чужой прогресс не виден");
  eq(r.body.activeAttempt, null, "у s2 нет активной попытки s1");

  // ------------------------------------------------------------------ gating before pass
  section("Гейтинг: доступность следующего узла и startNode при обязательном тесте");
  const view = async (student) => (await api("GET", `/api/v1/me/courses/${cid}`, { cookie: student.cookie }, 200, `${student.name}: studentCourseView`)).body;
  async function nodeOf(student, nid) { const v = await view(student); const n = v.nodes.find((x) => x.id === nid); ok(Boolean(n), `${student.name}: узел ${nid} есть в view`); return n; }
  let s1n1 = await nodeOf(s1, n1.id), s1n2 = await nodeOf(s1, n2.id), s1n3 = await nodeOf(s1, n3.id);
  eq(s1n1.status, "available", "s1: n1 доступен");
  eq(s1n2.status, "locked", "s1: n2 заблокирован (тест не пройден, n1 не завершён)");
  eq(s1n3.status, "locked", "s1: n3 (предпосылка n1) заблокирован до завершения n1");
  eq(s1n1.theory, { materialId: mat.id, isPublished: true, requiredForProgression: true, testPassed: false, passedAt: null, attemptsCount: 0, gatingActive: true }, "s1: n1.theory — gatingActive=true, тест не пройден");
  ok(!("theory" in s1n2), "n2 без материала: ключа theory нет");
  ok(!("theory" in s1n3), "n3 без материала: ключа theory нет");
  for (const forbidden of ["blocks", "sections", "questions"]) ok(!(forbidden in s1n1), `studentCourseView не отдаёт содержимое теории (${forbidden})`);
  await api("POST", startNode(cid, n2.id), { cookie: s1.cookie }, 409, "s1 start n2, когда n1 не завершён и тест не пройден → 409", "NODE_LOCKED");
  r = await api("POST", startNode(cid, n1.id), { cookie: s1.cookie }, 200, "s1 start n1 (обычный урок)");
  eq(r.body.node.id, n1.id, "start n1 возвращает узел n1");
  s1n2 = await nodeOf(s1, n2.id);
  eq(s1n2.status, "locked", "s1: n2 всё ещё заблокирован после start n1 без теста");
  eq((await pool.query("SELECT count(*)::int AS c FROM course_node_progress WHERE student_id=$1 AND node_id=$2", [s1.id, n2.id])).rows[0].c, 0, "попытка start n2 не создала прогресс");

  // ------------------------------------------------------------------ attempt 1: fail
  section("Попытка 1: старт/возобновление, неверные ответы, идемпотентность, провал");
  r = await api("POST", `${S(cid, n1.id)}/attempts`, { cookie: s1.cookie }, 201, "s1 старт попытки 1 → 201");
  eq(r.body.resumed, false, "resumed=false");
  let a1 = r.body.attempt;
  eq(a1.attemptNumber, 1, "attemptNumber=1");
  eq(a1.status, "in_progress", "status=in_progress");
  eq(a1.questionCount, 3, "questionCount=3");
  eq(a1.thresholdPercent, 60, "thresholdPercent=60");
  eq(a1.passScore, 2, "passScore=2");
  eq(a1.maxScore, 3, "maxScore=3");
  eq(a1.answeredCount, 0, "answeredCount=0");
  eq(a1.questions.map((q) => ({ id: q.id, position: q.position, prompt: q.prompt, options: q.options.map((o) => ({ id: o.id, position: o.position, text: o.text })) })), Q.map((q) => ({ id: q.id, position: q.position, prompt: q.prompt, options: q.options.map((o) => ({ id: o.id, position: o.position, text: o.text })) })), "вопросы попытки = материал, без ответов");
  eq(a1.answers, [], "ответов пока нет");
  assertNoAnswerKeys(a1, "активная попытка 1");
  ok(!JSON.stringify(r.body).includes("2+2=4."), "объяснение не раскрыто до ответа");
  r = await api("POST", `${S(cid, n1.id)}/attempts`, { cookie: s1.cookie }, 200, "повторный start → 200, возобновление");
  eq(r.body.resumed, true, "resumed=true");
  eq(r.body.attempt.id, a1.id, "возвращена та же попытка");
  eq((await pool.query("SELECT count(*)::int AS c FROM learning_theory_attempts WHERE student_id=$1", [s1.id])).rows[0].c, 1, "в БД ровно одна попытка");
  r = await api("GET", S(cid, n1.id), { cookie: s1.cookie }, 200, "reload: GET теории при активной попытке");
  th = r.body;
  eq(th.activeAttempt.id, a1.id, "GET: activeAttempt — та же попытка (resume после reload)");
  eq(th.activeAttempt.questions, a1.questions, "GET: вопросы активной попытки");
  eq(th.activeAttempt.answers, [], "GET: ответов нет");
  assertNoAnswerKeys(th, "student GET при активной попытке 1");
  eq(th.test.attemptsCount, 1, "test.attemptsCount=1");
  eq(th.test.passed, false, "test.passed=false");
  eq(th.test.lastAttempt.status, "in_progress", "test.lastAttempt.status=in_progress");
  eq(th.material.canStart, true, "material.canStart=true при активной попытке");

  // wrong answer q1
  r = await api("POST", answerUrl(cid, n1.id, a1.id), { cookie: s1.cookie, body: { questionId: Q[0].id, optionId: wrong(Q[0]).id } }, 200, "ответ q1 (неверный)");
  let ans = r.body;
  eq(ans.answer.correct, false, "q1: correct=false");
  eq(ans.answer.correctOptionId, correct(Q[0]).id, "q1: раскрыт correctOptionId отвеченного вопроса");
  eq(ans.answer.explanation, Q[0].explanation, "q1: раскрыто объяснение отвеченного вопроса");
  eq(ans.answer.selectedOptionId, wrong(Q[0]).id, "q1: selectedOptionId");
  eq(ans.answer.replayed, false, "q1: replayed=false");
  eq(typeof ans.answer.answeredAt, "string", "q1: answeredAt — строка");
  eq(ans.progress, { answeredCount: 1, questionCount: 3, score: 0, status: "in_progress", finished: false, passed: false, passScore: 2, thresholdPercent: 60 }, "q1: progress после неверного ответа");
  eq(ans.result, null, "q1: result=null (тест не завершён)");
  ok(!JSON.stringify(r.body).includes(Q[1].explanation) && !JSON.stringify(r.body).includes(Q[2].explanation), "ответ q1 не раскрывает объяснения других вопросов");
  ok(!JSON.stringify(r.body).includes(correct(Q[1]).id) && !JSON.stringify(r.body).includes(correct(Q[2]).id), "ответ q1 не раскрывает правильные варианты других вопросов");
  eq((await pool.query("SELECT count(*)::int AS c FROM learning_theory_answers WHERE attempt_id=$1", [a1.id])).rows[0].c, 1, "в БД 1 ответ");
  // duplicate same
  r = await api("POST", answerUrl(cid, n1.id, a1.id), { cookie: s1.cookie, body: { questionId: Q[0].id, optionId: wrong(Q[0]).id } }, 200, "повторная отправка того же ответа q1");
  eq(r.body.answer.replayed, true, "повтор: replayed=true");
  eq(r.body.answer.correct, false, "повтор: correct=false");
  eq(r.body.answer.explanation, ans.answer.explanation, "повтор: explanation тот же");
  eq(r.body.answer.answeredAt, ans.answer.answeredAt, "повтор: answeredAt не изменился");
  eq(r.body.progress, ans.progress, "повтор: progress не изменился (score 0)");
  eq(r.body.result, null, "повтор: result=null");
  eq((await pool.query("SELECT count(*)::int AS c FROM learning_theory_answers WHERE attempt_id=$1", [a1.id])).rows[0].c, 1, "повтор не создал дубль ответа");
  // duplicate different
  await api("POST", answerUrl(cid, n1.id, a1.id), { cookie: s1.cookie, body: { questionId: Q[0].id, optionId: correct(Q[0]).id } }, 409, "повтор q1 с другим вариантом → 409", "ANSWER_ALREADY_SUBMITTED");
  eq((await pool.query("SELECT selected_option_id, is_correct FROM learning_theory_answers WHERE attempt_id=$1 AND question_id=$2", [a1.id, Q[0].id])).rows[0], { selected_option_id: wrong(Q[0]).id, is_correct: false }, "первый ответ не перезаписан");
  // invalid option / unknown question
  await api("POST", answerUrl(cid, n1.id, a1.id), { cookie: s1.cookie, body: { questionId: Q[0].id, optionId: wrong(Q[1]).id } }, 400, "вариант из другого вопроса → 400", "INVALID_OPTION");
  await api("POST", answerUrl(cid, n1.id, a1.id), { cookie: s1.cookie, body: { questionId: randomUUID(), optionId: wrong(Q[1]).id } }, 404, "несуществующий questionId → 404", "QUESTION_NOT_FOUND");
  await api("POST", answerUrl(cid, n1.id, a1.id), { cookie: s1.cookie, body: { questionId: Q[1].id } }, 400, "ответ без optionId → 400", "VALIDATION_ERROR");
  await api("POST", answerUrl(cid, n1.id, a1.id), { cookie: s1.cookie, body: { questionId: Q[1].id, optionId: correct(Q[1]).id, extra: 1 } }, 400, "ответ с лишним полем → 400", "VALIDATION_ERROR");
  await api("POST", answerUrl(cid, n1.id, randomUUID()), { cookie: s1.cookie, body: { questionId: Q[1].id, optionId: correct(Q[1]).id } }, 404, "несуществующая попытка → 404", "ATTEMPT_NOT_FOUND");
  await api("POST", answerUrl(cid, n2.id, a1.id), { cookie: s1.cookie, body: { questionId: Q[1].id, optionId: correct(Q[1]).id } }, 404, "попытка через другой узел → 404", "ATTEMPT_NOT_FOUND");
  // q2 correct
  r = await api("POST", answerUrl(cid, n1.id, a1.id), { cookie: s1.cookie, body: { questionId: Q[1].id, optionId: correct(Q[1]).id } }, 200, "ответ q2 (верный)");
  eq(r.body.answer.correct, true, "q2: correct=true");
  eq(r.body.answer.correctOptionId, correct(Q[1]).id, "q2: correctOptionId");
  eq(r.body.answer.explanation, Q[1].explanation, "q2: explanation");
  eq(r.body.progress.answeredCount, 2, "q2: answeredCount=2");
  eq(r.body.progress.score, 1, "q2: score=1");
  eq(r.body.progress.finished, false, "q2: finished=false");
  eq(r.body.result, null, "q2: result=null");
  // intermediate reload
  r = await api("GET", S(cid, n1.id), { cookie: s1.cookie }, 200, "reload после 2 ответов");
  eq(r.body.activeAttempt.answers.map((a) => a.questionId), [Q[0].id, Q[1].id], "reload: 2 ответа сохранены");
  eq(r.body.activeAttempt.answers.map((a) => a.correct), [false, true], "reload: результаты ответов сохранены");
  eq(r.body.activeAttempt.answeredCount, 2, "reload: answeredCount=2");
  eq(r.body.activeAttempt.questions.map((q) => q.id), Q.map((q) => q.id), "reload: вопросы на месте");
  ok(r.body.activeAttempt.questions.every((q) => q.options.every((o) => !("isCorrect" in o))), "reload: у неотвеченных вопросов нет правильных ответов");
  // q3 wrong -> fail
  r = await api("POST", answerUrl(cid, n1.id, a1.id), { cookie: s1.cookie, body: { questionId: Q[2].id, optionId: wrong(Q[2]).id } }, 200, "ответ q3 (неверный, последний)");
  ans = r.body;
  eq(ans.answer.correct, false, "q3: correct=false");
  eq(ans.answer.correctOptionId, correct(Q[2]).id, "q3: correctOptionId");
  eq(ans.progress, { answeredCount: 3, questionCount: 3, score: 1, status: "failed", finished: true, passed: false, passScore: 2, thresholdPercent: 60 }, "q3: progress — тест завершён, failed, score 1");
  eq(ans.result, { finished: true, status: "failed", passed: false, score: 1, maxScore: 3, passScore: 2, thresholdPercent: 60, scorePercent: 33, reward: { coins: 0, xp: 0, granted: false, alreadyGranted: false } }, "q3: result — failed, 33%, без награды");
  let a1row = (await pool.query("SELECT status, score, score_percent, reward_granted, completed_at FROM learning_theory_attempts WHERE id=$1", [a1.id])).rows[0];
  eq({ status: a1row.status, score: a1row.score, score_percent: a1row.score_percent, reward_granted: a1row.reward_granted }, { status: "failed", score: 1, score_percent: 33, reward_granted: false }, "БД попытки 1: failed/1/33%/reward_granted=false");
  ok(a1row.completed_at instanceof Date, "completed_at заполнен");
  // duplicate final answer
  r = await api("POST", answerUrl(cid, n1.id, a1.id), { cookie: s1.cookie, body: { questionId: Q[2].id, optionId: wrong(Q[2]).id } }, 200, "повторная отправка последнего ответа q3");
  eq(r.body.answer.replayed, true, "повтор q3: replayed=true");
  eq(r.body.result, ans.result, "повтор q3: result тот же (failed)");
  eq(r.body.progress, ans.progress, "повтор q3: progress тот же");
  eq((await pool.query("SELECT count(*)::int AS c FROM learning_theory_answers WHERE attempt_id=$1", [a1.id])).rows[0].c, 3, "повторов ответов в БД нет — 3");
  eq((await ledger(s1.id)).length, 0, "наград после провала нет");
  // course still blocked
  s1n1 = await nodeOf(s1, n1.id); s1n2 = await nodeOf(s1, n2.id);
  eq(s1n1.status, "in_progress", "s1: n1 in_progress (тест не завершает урок)");
  eq(s1n1.theory.testPassed, false, "s1: n1.theory.testPassed=false");
  eq(s1n1.theory.attemptsCount, 1, "s1: n1.theory.attemptsCount=1");
  eq(s1n2.status, "locked", "s1: n2 всё ещё locked");
  await api("POST", startNode(cid, n2.id), { cookie: s1.cookie }, 409, "s1 start n2 после провала (n1 не завершён) → 409", "NODE_LOCKED");
  // student history shows own revealed answers
  r = await api("GET", `${S(cid, n1.id)}/attempts`, { cookie: s1.cookie }, 200, "s1 GET истории после попытки 1");
  eq(r.body.attempts.length, 1, "в истории s1 одна попытка");
  let hist1 = r.body.attempts[0];
  eq(hist1.id, a1.id, "история: id попытки 1");
  eq({ status: hist1.status, passed: hist1.passed, score: hist1.score, maxScore: hist1.maxScore, passScore: hist1.passScore, thresholdPercent: hist1.thresholdPercent, scorePercent: hist1.scorePercent, rewardGranted: hist1.rewardGranted, rewardCoins: hist1.rewardCoins, rewardXp: hist1.rewardXp, attemptNumber: hist1.attemptNumber }, { status: "failed", passed: false, score: 1, maxScore: 3, passScore: 2, thresholdPercent: 60, scorePercent: 33, rewardGranted: false, rewardCoins: 25, rewardXp: 15, attemptNumber: 1 }, "история: итоги попытки 1");
  eq(hist1.answers.length, 3, "история: 3 ответа с раскрытием");
  eq(hist1.answers[0], { questionId: Q[0].id, questionPosition: 1, prompt: Q[0].prompt, selectedOptionId: wrong(Q[0]).id, selectedOptionText: wrong(Q[0]).text, correctOptionId: correct(Q[0]).id, correctOptionText: correct(Q[0]).text, correct: false, explanation: Q[0].explanation, answeredAt: hist1.answers[0].answeredAt }, "история: ответ q1 раскрыт полностью (выбор, правильный вариант, объяснение)");
  ok(hist1.answers.every((a) => typeof a.answeredAt === "string"), "история: answeredAt у каждого ответа");
  eq(hist1.answers.map((a) => a.correct), [false, true, false], "история: correct по вопросам");
  // theory after failed attempt
  r = await api("GET", S(cid, n1.id), { cookie: s1.cookie }, 200, "s1 GET теории после провала");
  eq(r.body.activeAttempt, null, "после провала активной попытки нет");
  eq(r.body.test.passed, false, "test.passed=false");
  eq(r.body.test.attemptsCount, 1, "test.attemptsCount=1");
  eq(r.body.test.bestScore, 1, "test.bestScore=1");
  eq(r.body.test.gating, true, "test.gating=true");
  eq(r.body.test.lastAttempt.id, a1.id, "test.lastAttempt — попытка 1");
  eq(r.body.progress.studiedSectionIds, ["sec-1", "sec-2", "sec-3"], "прогресс теории сохранился после попытки");
  assertNoAnswerKeys({ questions: r.body.questions, activeAttempt: r.body.activeAttempt }, "GET теории после провала (текущие вопросы)");

  // ------------------------------------------------------------------ attempt 2: pass, reward
  section("Попытка 2: успех, награда ровно один раз через ledger; повторные успешные попытки без награды");
  r = await api("POST", `${S(cid, n1.id)}/attempts`, { cookie: s1.cookie }, 201, "s1 старт попытки 2 → 201");
  eq(r.body.resumed, false, "resumed=false");
  const a2 = r.body.attempt;
  eq(a2.attemptNumber, 2, "attemptNumber=2");
  ok(a2.id !== a1.id, "новая попытка имеет новый id");
  ok(a2.questions.every((q) => q.options.every((o) => !("isCorrect" in o))), "вопросы попытки 2 без правильных ответов");
  r = await api("POST", `${S(cid, n1.id)}/attempts`, { cookie: s1.cookie }, 200, "повторный start во время попытки 2");
  eq(r.body.resumed, true, "resumed=true");
  eq(r.body.attempt.id, a2.id, "возвращена попытка 2");
  r = await api("POST", answerUrl(cid, n1.id, a2.id), { cookie: s1.cookie, body: { questionId: Q[0].id, optionId: correct(Q[0]).id } }, 200, "попытка 2: q1 верно");
  eq(r.body.answer.correct, true, "q1: correct=true");
  eq(r.body.progress.score, 1, "после q1 score=1");
  eq(r.body.result, null, "после q1 result=null");
  eq((await ledger(s1.id)).length, 0, "награда не начислена до завершения теста");
  r = await api("POST", answerUrl(cid, n1.id, a2.id), { cookie: s1.cookie, body: { questionId: Q[1].id, optionId: correct(Q[1]).id } }, 200, "попытка 2: q2 верно — порог достигнут, но отвечены не все вопросы");
  eq(r.body.answer.correct, true, "q2: correct=true");
  eq(r.body.progress, { answeredCount: 2, questionCount: 3, score: 2, status: "in_progress", finished: false, passed: false, passScore: 2, thresholdPercent: 60 }, "после q2: score=2 (порог достигнут), но finished=false — итог только после ответа на последний вопрос");
  eq(r.body.result, null, "после q2: result=null, награда ещё не начислена");
  eq((await ledger(s1.id)).length, 0, "награда не начислена до ответа на последний вопрос");
  r = await api("POST", answerUrl(cid, n1.id, a2.id), { cookie: s1.cookie, body: { questionId: Q[2].id, optionId: wrong(Q[2]).id } }, 200, "попытка 2: q3 неверно (последний вопрос)");
  eq(r.body.answer.correct, false, "q3: correct=false");
  eq(r.body.progress, { answeredCount: 3, questionCount: 3, score: 2, status: "passed", finished: true, passed: true, passScore: 2, thresholdPercent: 60 }, "после q3: finished=true, passed=true, score=2 (score>=passScore, несмотря на неверный последний ответ)");
  eq(r.body.result, { finished: true, status: "passed", passed: true, score: 2, maxScore: 3, passScore: 2, thresholdPercent: 60, scorePercent: 67, reward: { coins: 25, xp: 15, granted: true, alreadyGranted: false } }, "result: passed, scorePercent=round(2*100/3)=67, награда 25/15 начислена");
  const answeredAtPass = r.body.answer.answeredAt;
  eq((await ledger(s1.id)), [{ reward_kind: "coins", amount: 25, source_id: mat.id }, { reward_kind: "xp", amount: 15, source_id: mat.id }], "ledger: ровно 2 строки (coins 25, xp 15), source=theory_test, source_id=материал");
  let a2row = (await pool.query("SELECT status, score, score_percent, reward_granted, completed_at FROM learning_theory_attempts WHERE id=$1", [a2.id])).rows[0];
  eq({ status: a2row.status, score: a2row.score, score_percent: a2row.score_percent, reward_granted: a2row.reward_granted }, { status: "passed", score: 2, score_percent: 67, reward_granted: true }, "БД попытки 2: passed/2/67%/reward_granted=true");
  // duplicate submission of the last answer after finish — replay, no new reward/answer
  r = await api("POST", answerUrl(cid, n1.id, a2.id), { cookie: s1.cookie, body: { questionId: Q[2].id, optionId: wrong(Q[2]).id } }, 200, "повтор q3 после завершения попытки 2");
  eq(r.body.answer.replayed, true, "повтор q3: replayed=true");
  eq(r.body.result.reward, { coins: 25, xp: 15, granted: true, alreadyGranted: true }, "повтор q3: награда не начислена повторно (alreadyGranted=true)");
  eq(r.body.result.status, "passed", "повтор q3: status=passed");
  eq(r.body.answer.answeredAt, answeredAtPass, "повтор q3: answeredAt не изменился");
  eq((await pool.query("SELECT count(*)::int AS c FROM learning_theory_answers WHERE attempt_id=$1", [a2.id])).rows[0].c, 3, "в попытке 2 ровно 3 ответа");
  eq((await ledger(s1.id)).length, 2, "повтор не добавил строк ledger");
  // passed, but lesson not completed yet
  s1n1 = await nodeOf(s1, n1.id); s1n2 = await nodeOf(s1, n2.id);
  eq(s1n1.status, "in_progress", "s1: после теста n1 всё ещё in_progress — тест не завершает урок");
  eq(s1n1.theory.testPassed, true, "s1: n1.theory.testPassed=true");
  eq(s1n1.theory.attemptsCount, 2, "s1: попыток 2");
  ok(typeof s1n1.theory.passedAt === "string", "s1: passedAt заполнен");
  eq(s1n1.theory.gatingActive, true, "s1: gatingActive=true");
  eq(s1n2.status, "locked", "s1: n2 ещё locked — преподаватель не подтвердил n1");
  await api("POST", startNode(cid, n2.id), { cookie: s1.cookie }, 409, "s1 start n2 без подтверждения урока → 409", "NODE_LOCKED");
  eq((await pool.query("SELECT status FROM course_node_progress WHERE student_id=$1 AND node_id=$2", [s1.id, n1.id])).rows[0].status, "in_progress", "БД: course_node_progress n1 = in_progress");

  // repeat successful attempt (attempt 3) — allowed, no reward
  r = await api("POST", `${S(cid, n1.id)}/attempts`, { cookie: s1.cookie }, 201, "s1 старт попытки 3 после успеха (безлимитные повторы) → 201");
  const a3 = r.body.attempt;
  eq(a3.attemptNumber, 3, "attemptNumber=3");
  eq(a3.status, "in_progress", "повторная попытка начата заново");
  for (let i = 0; i < 3; i++) {
    r = await api("POST", answerUrl(cid, n1.id, a3.id), { cookie: s1.cookie, body: { questionId: Q[i].id, optionId: correct(Q[i]).id } }, 200, `попытка 3: q${i + 1} верно`);
    eq(r.body.answer.correct, true, `попытка 3 q${i + 1}: correct=true`);
  }
  eq(r.body.progress, { answeredCount: 3, questionCount: 3, score: 3, status: "passed", finished: true, passed: true, passScore: 2, thresholdPercent: 60 }, "попытка 3: 3 из 3, passed");
  eq(r.body.result, { finished: true, status: "passed", passed: true, score: 3, maxScore: 3, passScore: 2, thresholdPercent: 60, scorePercent: 100, reward: { coins: 25, xp: 15, granted: false, alreadyGranted: true } }, "попытка 3: reward.granted=false, alreadyGranted=true — повторной награды нет");
  eq((await ledger(s1.id)), [{ reward_kind: "coins", amount: 25, source_id: mat.id }, { reward_kind: "xp", amount: 15, source_id: mat.id }], "ledger после успешного повтора не изменился (2 строки, 25/15)");
  eq((await pool.query("SELECT reward_granted FROM learning_theory_attempts WHERE id=$1", [a3.id])).rows[0].reward_granted, false, "БД попытки 3: reward_granted=false");
  eq((await pool.query("SELECT count(*)::int AS c FROM learning_theory_attempts WHERE student_id=$1", [s1.id])).rows[0].c, 3, "в БД 3 попытки (история сохранена)");
  r = await api("GET", `${S(cid, n1.id)}/attempts`, { cookie: s1.cookie }, 200, "s1 история после 3 попыток");
  eq(r.body.attempts.map((a) => [a.attemptNumber, a.status, a.score, a.rewardGranted]), [[3, "passed", 3, false], [2, "passed", 2, true], [1, "failed", 1, false]], "история: 3 попытки от новой к старой, rewardGranted только у первой успешной");
  eq(r.body.attempts[1].answers.length, 3, "у попытки 2 в истории 3 ответа");
  eq(r.body.attempts[2].answers.length, 3, "у попытки 1 в истории 3 ответа");
  r = await api("GET", S(cid, n1.id), { cookie: s1.cookie }, 200, "s1 GET теории после 3 попыток");
  eq({ passed: r.body.test.passed, attemptsCount: r.body.test.attemptsCount, bestScore: r.body.test.bestScore, lastAttempt: r.body.test.lastAttempt.attemptNumber }, { passed: true, attemptsCount: 3, bestScore: 3, lastAttempt: 3 }, "test: passed=true, attemptsCount=3, bestScore=3, lastAttempt=3");

  // ------------------------------------------------------------------ teacher confirms lesson
  section("Подтверждение урока преподавателем обязательно; после него следующий узел открывается");
  await api("PUT", `/api/v1/courses/${cid}/students/${s1.id}/progress/${n1.id}`, { cookie: teacherA, body: { status: "completed" } }, 200, "преподаватель подтверждает урок n1 для s1");
  s1n1 = await nodeOf(s1, n1.id); s1n2 = await nodeOf(s1, n2.id);
  eq(s1n1.status, "completed", "s1: n1 completed после подтверждения преподавателем");
  eq(s1n1.theory.testPassed, true, "s1: тест по-прежнему пройден");
  eq(s1n2.status, "available", "s1: n2 available после completed n1 + passed теста");
  r = await api("POST", startNode(cid, n2.id), { cookie: s1.cookie }, 200, "s1 start n2 после подтверждения урока и теста");
  eq(r.body.node.id, n2.id, "start n2 вернул n2");
  eq((await nodeOf(s1, n2.id)).status, "in_progress", "s1: n2 in_progress после start");

  // ------------------------------------------------------------------ snapshot survives material edit
  section("Снапшот попытки: незавершённая попытка продолжается на исходном материале после изменения материала");
  r = await api("POST", `${S(cid, n1.id)}/attempts`, { cookie: s1.cookie }, 201, "s1 старт попытки 4 (до редактирования)");
  const a4 = r.body.attempt;
  eq(a4.attemptNumber, 4, "attemptNumber=4");
  r = await api("POST", answerUrl(cid, n1.id, a4.id), { cookie: s1.cookie, body: { questionId: Q[0].id, optionId: wrong(Q[0]).id } }, 200, "попытка 4: q1 неверно");
  eq(r.body.answer.correct, false, "попытка 4 q1: correct=false");
  eq(r.body.progress.score, 0, "попытка 4: score=0, ответов 1");

  const blocksV2 = [
    { id: "n-heading", type: "heading", text: "Новая версия: заголовок" },
    { id: "n-text", type: "text", text: "Обновлённый текст теории." },
    { id: "n-code", type: "code", title: "Пример кода", language: "python", code: "print(42)" },
  ];
  const sectionsV2 = [{ id: "new-1", title: "Новый раздел", blockIds: ["n-heading", "n-text"] }, { id: "new-2", title: "Код", blockIds: ["n-code"] }];
  const Qv2 = [
    { prompt: "НОВЫЙ вопрос A", explanation: "Новое объяснение A", options: [{ text: "A1" }, { text: "A2", isCorrect: true }] },
    { prompt: "НОВЫЙ вопрос B", explanation: "Новое объяснение B", options: [{ text: "B1", isCorrect: true }, { text: "B2" }, { text: "B3" }] },
  ];
  const matV2 = { title: "Новая теория", blocks: blocksV2, sections: sectionsV2, questions: Qv2, thresholdPercent: 100, requiredForProgression: true, isPublished: true, rewardCoins: 999, rewardXp: 999, expectedRevision: 2 };
  r = await api("PUT", T(cid, n1.id), { cookie: teacherA, body: matV2 }, 200, "преподаватель заменяет материал (revision 3: новые вопросы, порог 100, награда 999/999)");
  let matNew = r.body.material;
  eq(matNew.revision, 3, "revision=3");
  eq(matNew.passScore, 2, "passScore нового материала = ceil(100*2/100)=2");
  eq(matNew.questionCount, 2, "questionCount нового материала = 2");
  eq(matNew.rewardCoins, 999, "rewardCoins=999");
  eq(matNew.rewardXp, 999, "rewardXp=999");
  const NQ = matNew.questions;
  ok(NQ.every((q) => !Q.some((old) => old.id === q.id)), "у новых вопросов новые id");
  ok(Q.every((old) => !NQ.some((q) => q.id === old.id)), "старые id вопросов удалены из материала");
  // s1 reload: attempt 4 still on OLD snapshot
  r = await api("GET", S(cid, n1.id), { cookie: s1.cookie }, 200, "s1 reload после редактирования материала");
  th = r.body;
  eq(th.activeAttempt.id, a4.id, "активная попытка 4 сохранена после редактирования");
  eq(th.activeAttempt.attemptNumber, 4, "attemptNumber=4");
  eq(th.activeAttempt.thresholdPercent, 60, "порог попытки 4 — исходный 60");
  eq(th.activeAttempt.passScore, 2, "passScore попытки 4 — исходный 2");
  eq(th.activeAttempt.questionCount, 3, "вопросов в попытке 4 — 3 (исходные)");
  eq(th.activeAttempt.questions.map((q) => ({ id: q.id, position: q.position, prompt: q.prompt, options: q.options.map((o) => ({ id: o.id, position: o.position, text: o.text })) })), Q.map((q) => ({ id: q.id, position: q.position, prompt: q.prompt, options: q.options.map((o) => ({ id: o.id, position: o.position, text: o.text })) })), "вопросы и варианты попытки 4 — исходный снапшот");
  assertNoAnswerKeys(th.questions, "GET после редактирования при активной попытке 4, top-level questions");
  assertNoAnswerKeys(th.activeAttempt.questions, "GET после редактирования при активной попытке 4, вопросы попытки");
  ok(th.activeAttempt.answers[0].correctOptionId === correct(Q[0]).id, "раскрыт correctOptionId только уже отвеченного q1 (неверный ответ)");
  eq(th.content, { title: mat.title, blocks: mat.blocks, sections: mat.sections }, "content — исходный материал (название, блоки, разделы; CRLF нормализован сервером в LF)");
  ok(th.content.blocks.find((b) => b.id === "b-text").text === "Текстовый блок.\nВторая строка.", "CRLF в тексте блока нормализован в LF");
  eq(th.questions.map((q) => q.id), Q.map((q) => q.id), "top-level questions — исходные вопросы попытки");
  eq({ title: th.material.title, thresholdPercent: th.material.thresholdPercent, passScore: th.material.passScore, questionCount: th.material.questionCount, rewardCoins: th.material.rewardCoins, rewardXp: th.material.rewardXp, revision: th.material.revision, isPublished: th.material.isPublished, requiredForProgression: th.material.requiredForProgression, canStart: th.material.canStart }, { title: "Основы TypeScript", thresholdPercent: 60, passScore: 2, questionCount: 3, rewardCoins: 25, rewardXp: 15, revision: 3, isPublished: true, requiredForProgression: true, canStart: true }, "material-метаданные попытки 4 — из снапшота (порог 60, награда 25/15), revision текущий 3");
  eq(th.progress.sections.map((x) => x.id), ["sec-1", "sec-2", "sec-3"], "разделы прогресса — из исходного снапшота");
  eq(th.progress.studiedSectionIds, ["sec-1", "sec-2", "sec-3"], "изученные разделы (sec-1..3) видны в исходной структуре");
  eq(th.activeAttempt.answers.length, 1, "ответ q1 (неверный) сохранён в активной попытке 4");
  eq(th.activeAttempt.answers[0].correct, false, "ответ q1 остался неверным");
  // continue with old ids
  r = await api("POST", answerUrl(cid, n1.id, a4.id), { cookie: s1.cookie, body: { questionId: Q[1].id, optionId: correct(Q[1]).id } }, 200, "попытка 4: q2 верно по старому id варианта");
  eq(r.body.answer.correct, true, "попытка 4 q2: correct=true (старый вариант принят)");
  eq(r.body.progress.score, 1, "попытка 4: score=1");
  r = await api("POST", answerUrl(cid, n1.id, a4.id), { cookie: s1.cookie, body: { questionId: Q[2].id, optionId: correct(Q[2]).id } }, 200, "попытка 4: q3 верно по старому id варианта");
  eq(r.body.answer.correct, true, "попытка 4 q3: correct=true");
  eq(r.body.result, { finished: true, status: "passed", passed: true, score: 2, maxScore: 3, passScore: 2, thresholdPercent: 60, scorePercent: 67, reward: { coins: 25, xp: 15, granted: false, alreadyGranted: true } }, "попытка 4: passed по старому порогу 60, награда из снапшота 25/15 НЕ начислена повторно");
  eq((await ledger(s1.id)), [{ reward_kind: "coins", amount: 25, source_id: mat.id }, { reward_kind: "xp", amount: 15, source_id: mat.id }], "ledger s1 после попытки 4: по-прежнему 2 строки 25/15 (999 не начислялись)");
  // new attempt uses new material
  r = await api("POST", `${S(cid, n1.id)}/attempts`, { cookie: s1.cookie }, 201, "s1 старт попытки 5 — уже по новому материалу");
  const a5 = r.body.attempt;
  eq(a5.attemptNumber, 5, "attemptNumber=5");
  eq(a5.thresholdPercent, 100, "попытка 5: thresholdPercent=100");
  eq(a5.passScore, 2, "попытка 5: passScore=2");
  eq(a5.thresholdPercent, 100, "попытка 5: порог 100");
  eq(a5.questionCount, 2, "попытка 5: questionCount=2");
  eq(a5.questions.map((q) => ({ id: q.id, position: q.position, prompt: q.prompt, options: q.options.map((o) => ({ id: o.id, position: o.position, text: o.text })) })), NQ.map((q) => ({ id: q.id, position: q.position, prompt: q.prompt, options: q.options.map((o) => ({ id: o.id, position: o.position, text: o.text })) })), "попытка 5: вопросы нового материала");
  assertNoAnswerKeys(a5, "активная попытка 5");
  eq({ coins: r.body.attempt.rewardCoins, xp: r.body.attempt.rewardXp }, { coins: 999, xp: 999 }, "попытка 5: rewardCoins/rewardXp = 999/999 из новой версии материала");
  r = await api("GET", S(cid, n1.id), { cookie: s1.cookie }, 200, "GET при активной попытке 5");
  eq(r.body.content, { title: "Новая теория", blocks: blocksV2, sections: sectionsV2 }, "content попытки 5 — новый материал");
  eq(r.body.questions.map((q) => q.id), NQ.map((q) => q.id), "top-level questions попытки 5 — новые вопросы");
  eq(r.body.progress.studiedSectionIds, [], "прогресс хранится по materialId и sectionId — старые отметки sec-1..3 не видны в новой структуре разделов");
  eq(r.body.progress.complete, false, "прогресс нового материала: 0 из 2 разделов");
  eq((await pool.query("SELECT section_id FROM learning_theory_progress WHERE student_id=$1 AND material_id=$2 ORDER BY section_id", [s1.id, mat.id])).rows.map((x) => x.section_id), ["sec-1", "sec-2", "sec-3"], "старые отметки изучения сохранены в БД (история прогресса не удалена)");
  r = await api("POST", answerUrl(cid, n1.id, a5.id), { cookie: s1.cookie, body: { questionId: Q[0].id, optionId: correct(Q[0]).id } }, 404, "попытка 5: старый questionId → 404", "QUESTION_NOT_FOUND");
  await api("POST", answerUrl(cid, n1.id, a5.id), { cookie: s1.cookie, body: { questionId: NQ[0].id, optionId: correct(NQ[0]).id } }, 200, "попытка 5: qA верно");
  r = await api("POST", answerUrl(cid, n1.id, a5.id), { cookie: s1.cookie, body: { questionId: NQ[1].id, optionId: wrong(NQ[1]).id } }, 200, "попытка 5: qB неверно");
  eq(r.body.progress, { answeredCount: 2, questionCount: 2, score: 1, status: "failed", finished: true, passed: false, passScore: 2, thresholdPercent: 100 }, "попытка 5: 1 из 2 при пороге 100 → failed");
  eq(r.body.result, { finished: true, status: "failed", passed: false, score: 1, maxScore: 2, passScore: 2, thresholdPercent: 100, scorePercent: 50, reward: { coins: 0, xp: 0, granted: false, alreadyGranted: false } }, "попытка 5: failed, 50%, награда 0");
  eq((await ledger(s1.id)), [{ reward_kind: "coins", amount: 25, source_id: mat.id }, { reward_kind: "xp", amount: 15, source_id: mat.id }], "ledger s1 не вырос: попытки 3–5 награду не фармят");
  // progress on new material while published, no active
  r = await api("POST", `${S(cid, n1.id)}/progress`, { cookie: s1.cookie, body: { sectionId: "new-1" } }, 200, "s1 отмечает раздел new-1 нового материала");
  eq(r.body.alreadyStudied, false, "new-1 изучен впервые");
  eq(r.body.progress.studiedSectionIds, ["new-1"], "прогресс нового материала: new-1");
  eq(r.body.progress.totalSections, 2, "totalSections=2");
  eq(r.body.progress.percent, 50, "percent=50");
  await api("POST", `${S(cid, n1.id)}/progress`, { cookie: s1.cookie, body: { sectionId: "sec-1" } }, 404, "старый раздел sec-1 в новом материале → 404", "SECTION_NOT_FOUND");

  // ------------------------------------------------------------------ unpublish
  section("Снятие с публикации: история и последний снапшот доступны только для чтения, новый старт запрещён");
  r = await api("PUT", T(cid, n1.id), { cookie: teacherA, body: { ...matV2, expectedRevision: 3, isPublished: false } }, 200, "преподаватель снимает материал с публикации (revision 4)");
  eq(r.body.material.revision, 4, "revision=4");
  eq(r.body.material.isPublished, false, "isPublished=false");
  r = await api("GET", S(cid, n1.id), { cookie: s1.cookie }, 200, "s1 GET снятого с публикации материала (есть история)");
  th = r.body;
  eq(th.activeAttempt, null, "активной попытки нет");
  eq(th.material.isPublished, false, "material.isPublished=false");
  eq(th.material.canStart, false, "material.canStart=false");
  eq(th.material.revision, 4, "material.revision=4");
  eq(th.content.title, "Новая теория", "content — снапшот последней попытки (новая теория)");
  eq(th.questions.map((q) => ({ id: q.id, prompt: q.prompt })), NQ.map((q) => ({ id: q.id, prompt: q.prompt })), "questions — снапшот последней попытки, без правильных ответов");
  assertNoAnswerKeys(th, "student GET снятого материала");
  eq({ isPublished: th.test.isPublished, requiredForProgression: th.test.requiredForProgression, gating: th.test.gating, passed: th.test.passed, attemptsCount: th.test.attemptsCount, bestScore: th.test.bestScore, lastAttempt: th.test.lastAttempt.attemptNumber }, { isPublished: false, requiredForProgression: false, gating: false, passed: true, attemptsCount: 5, bestScore: 3, lastAttempt: 5 }, "test: isPublished=false, gating=false, passed=true, attemptsCount=5, bestScore=3, lastAttempt=5");
  eq({ rewardCoins: th.material.rewardCoins, rewardXp: th.material.rewardXp, thresholdPercent: th.material.thresholdPercent, passScore: th.material.passScore }, { rewardCoins: 999, rewardXp: 999, thresholdPercent: 100, passScore: 2 }, "метаданные последнего снапшота: 999/999, порог 100");
  eq(th.progress.studiedSectionIds, ["new-1"], "прогресс изучения сохранён");
  r = await api("GET", `${S(cid, n1.id)}/attempts`, { cookie: s1.cookie }, 200, "s1 история при снятом материале");
  eq(r.body.attempts.length, 5, "история: все 5 попыток");
  eq(r.body.attempts.map((a) => a.attemptNumber), [5, 4, 3, 2, 1], "история: порядок 5,4,3,2,1");
  eq(r.body.attempts.find((a) => a.attemptNumber === 1).answers[0].prompt, "Сколько будет 2+2?", "история: попытка 1 хранит исходные тексты вопросов");
  eq(r.body.attempts.find((a) => a.attemptNumber === 4).answers.length, 3, "история: попытка 4 хранит 3 ответа");
  await api("POST", `${S(cid, n1.id)}/attempts`, { cookie: s1.cookie }, 409, "старт попытки по снятому материалу → 409", "THEORY_NOT_PUBLISHED");
  await api("POST", `${S(cid, n1.id)}/progress`, { cookie: s1.cookie, body: { sectionId: "new-2" } }, 409, "progress по снятому материалу без активной попытки → 409", "THEORY_NOT_PUBLISHED");
  eq((await pool.query("SELECT count(*)::int AS c FROM learning_theory_attempts WHERE student_id=$1", [s1.id])).rows[0].c, 5, "запрещённый старт не создал попытку");
  s1n1 = await nodeOf(s1, n1.id); s1n2 = await nodeOf(s1, n2.id);
  eq(s1n1.theory, { materialId: mat.id, isPublished: false, requiredForProgression: true, testPassed: true, passedAt: s1n1.theory.passedAt, attemptsCount: 5, gatingActive: false }, "s1 view: gatingActive=false (снят с публикации), testPassed=true, attemptsCount=5");
  eq(s1n2.status, "in_progress", "s1: n2 in_progress (уже начат ранее)");

  // ------------------------------------------------------------------ s2: flags, ownership, own history
  section("Флаги обязательности: тест обязателен только если опубликован и requiredForProgression=true; s2 — свой прогресс/попытки");
  let s2n1 = await nodeOf(s2, n1.id), s2n2 = await nodeOf(s2, n2.id);
  eq(s2n1.status, "available", "s2: n1 available");
  eq(s2n2.status, "locked", "s2: n2 locked (n1 не завершён)");
  eq(s2n1.theory, { materialId: mat.id, isPublished: false, requiredForProgression: true, testPassed: false, passedAt: null, attemptsCount: 0, gatingActive: false }, "s2 view при неопубл. материале: gatingActive=false");
  await api("POST", startNode(cid, n2.id), { cookie: s2.cookie }, 409, "s2 start n2 до подтверждения n1 → 409", "NODE_LOCKED");

  await api("PUT", `/api/v1/courses/${cid}/students/${s2.id}/progress/${n1.id}`, { cookie: teacherA, body: { status: "completed" } }, 200, "преподаватель подтверждает урок n1 для s2 (тест ещё не пройден)");
  s2n1 = await nodeOf(s2, n1.id); s2n2 = await nodeOf(s2, n2.id);
  eq(s2n1.status, "completed", "s2: n1 completed преподавателем без теста");
  eq(s2n2.status, "available", "s2: n2 available — материал снят с публикации, обязательность не действует");
  eq(s2n1.theory.gatingActive, false, "s2: gatingActive=false");
  r = await api("POST", `${S(cid, n1.id)}/attempts`, { cookie: s2.cookie }, 409, "s2 старт по снятому материалу → 409", "THEORY_NOT_PUBLISHED");
  eq((await pool.query("SELECT count(*)::int AS c FROM learning_theory_attempts WHERE student_id=$1", [s2.id])).rows[0].c, 0, "у s2 попыток не создано");

  r = await api("PUT", T(cid, n1.id), { cookie: teacherA, body: { ...matV2, expectedRevision: 4, isPublished: true, requiredForProgression: false } }, 200, "материал опубликован, requiredForProgression=false (revision 5)");
  eq({ revision: r.body.material.revision, isPublished: r.body.material.isPublished, requiredForProgression: r.body.material.requiredForProgression }, { revision: 5, isPublished: true, requiredForProgression: false }, "revision=5, isPublished=true, requiredForProgression=false");
  s2n1 = await nodeOf(s2, n1.id); s2n2 = await nodeOf(s2, n2.id);
  eq(s2n1.theory.gatingActive, false, "s2 view: gatingActive=false при requiredForProgression=false");
  eq(s2n1.theory.isPublished, true, "s2 view: isPublished=true");
  eq(s2n1.theory.requiredForProgression, false, "s2 view: requiredForProgression=false");
  eq(s2n2.status, "available", "s2: n2 available — тест не обязателен для продвижения");
  r = await api("GET", S(cid, n1.id), { cookie: s2.cookie }, 200, "s2 GET теории при required=false");
  assertNoAnswerKeys(r.body, "s2 GET теории (текущий материал, required=false)");
  eq(r.body.questions.map((q) => ({ position: q.position, prompt: q.prompt, options: q.options.map((o) => ({ position: o.position, text: o.text })) })), NQ.map((q) => ({ position: q.position, prompt: q.prompt, options: q.options.map((o) => ({ position: o.position, text: o.text })) })), "s2: текущие вопросы материала (id вопросов пересозданы при PUT, тексты совпадают)");
  ok(r.body.questions.every((q) => !NQ.some((n) => n.id === q.id)), "s2: id вопросов принадлежат актуальной ревизии материала, а не старой");
  eq({ gating: r.body.test.gating, requiredForProgression: r.body.test.requiredForProgression, isPublished: r.body.test.isPublished, passed: r.body.test.passed, attemptsCount: r.body.test.attemptsCount, bestScore: r.body.test.bestScore }, { gating: false, requiredForProgression: false, isPublished: true, passed: false, attemptsCount: 0, bestScore: null }, "s2 test: gating=false, required=false, isPublished=true, попыток 0");
  eq(r.body.progress.studiedSectionIds, [], "s2: свой прогресс пуст");

  r = await api("PUT", T(cid, n1.id), { cookie: teacherA, body: { ...matV2, expectedRevision: 5 } }, 200, "материал снова опубликован и обязателен (revision 6)");
  eq({ revision: r.body.material.revision, isPublished: r.body.material.isPublished, requiredForProgression: r.body.material.requiredForProgression }, { revision: 6, isPublished: true, requiredForProgression: true }, "revision=6, isPublished=true, requiredForProgression=true");
  s2n1 = await nodeOf(s2, n1.id); s2n2 = await nodeOf(s2, n2.id);
  eq(s2n1.theory.gatingActive, true, "s2 view: gatingActive=true");
  eq(s2n2.status, "locked", "s2: n2 locked — n1 completed, но обязательный тест не пройден");
  await api("POST", startNode(cid, n2.id), { cookie: s2.cookie }, 409, "s2 start n2 при completed n1 и непройденном тесте → 409", "THEORY_TEST_REQUIRED");
  eq((await pool.query("SELECT count(*)::int AS c FROM course_node_progress WHERE student_id=$1 AND node_id=$2", [s2.id, n2.id])).rows[0].c, 0, "заблокированный старт не создал прогресс n2");
  s1n2 = await nodeOf(s1, n2.id);
  eq(s1n2.status, "in_progress", "s1: n2 остаётся in_progress (s1 ранее прошёл тест)");

  // s2 starts and partially answers
  r = await api("POST", `${S(cid, n1.id)}/attempts`, { cookie: s2.cookie }, 201, "s2 старт своей попытки 1");
  const s2a1 = r.body.attempt;
  eq(s2a1.attemptNumber, 1, "s2: attemptNumber=1");
  eq({ coins: s2a1.rewardCoins, xp: s2a1.rewardXp, thresholdPercent: s2a1.thresholdPercent, passScore: s2a1.passScore }, { coins: 999, xp: 999, thresholdPercent: 100, passScore: 2 }, "s2: попытка использует новую награду 999/999 и порог 100");
  const SQ = s2a1.questions;
  const s2Correct = (i) => SQ[i].options.find((o) => o.position === correct(NQ[i]).position).id; // правильный вариант по позиции из учительского эталона
  eq(SQ.map((q) => ({ position: q.position, prompt: q.prompt, options: q.options.map((o) => ({ position: o.position, text: o.text })) })), NQ.map((q) => ({ position: q.position, prompt: q.prompt, options: q.options.map((o) => ({ position: o.position, text: o.text })) })), "s2: попытка 1 использует вопросы ревизии 6 (та же структура, новые id)");
  r = await api("POST", answerUrl(cid, n1.id, s2a1.id), { cookie: s2.cookie, body: { questionId: SQ[0].id, optionId: s2Correct(0) } }, 200, "s2: отвечает qA верно (первый из двух)");
  eq(r.body.answer.correct, true, "s2 qA: correct=true (раскрыт только после ответа)");
  eq(r.body.answer.correctOptionId, s2Correct(0), "s2 qA: correctOptionId раскрыт после проверки");
  eq(r.body.progress, { answeredCount: 1, questionCount: 2, score: 1, status: "in_progress", finished: false, passed: false, passScore: 2, thresholdPercent: 100 }, "s2 после qA: score=1, finished=false, порог 100");
  eq((await ledger(s2.id)).length, 0, "s2: наград нет до завершения теста");
  eq(r.body.result, null, "s2 после qA: result=null");

  // isolation
  await api("POST", answerUrl(cid, n1.id, s2a1.id), { cookie: s1.cookie, body: { questionId: SQ[1].id, optionId: s2Correct(1) } }, 404, "s1 пытается ответить в попытке s2 → 404", "ATTEMPT_NOT_FOUND");
  await api("POST", answerUrl(cid, n1.id, a1.id), { cookie: s2.cookie, body: { questionId: Q[1].id, optionId: wrong(Q[1]).id } }, 404, "s2 пытается ответить в попытке s1 → 404", "ATTEMPT_NOT_FOUND");
  eq((await pool.query("SELECT count(*)::int AS c FROM learning_theory_answers WHERE attempt_id=$1", [s2a1.id])).rows[0].c, 1, "попытка s2: посторонний ответ не добавлен");
  r = await api("GET", `${S(cid, n1.id)}/attempts`, { cookie: s2.cookie }, 200, "s2 GET своей истории");
  eq(r.body.attempts.length, 1, "s2 видит только свою 1 попытку");
  eq(r.body.attempts[0].id, s2a1.id, "s2 история: id его попытки");
  eq(r.body.attempts[0].studentId, s2.id, "s2 история: studentId=s2");
  eq(r.body.attempts[0].answers.length, 1, "s2 история: раскрыт его 1 ответ");
  eq(r.body.attempts[0].rewardGranted, false, "s2 история: rewardGranted=false");
  r = await api("GET", S(cid, n1.id), { cookie: s2.cookie }, 200, "s2 GET теории при своей активной попытке");
  eq(r.body.activeAttempt.id, s2a1.id, "s2: activeAttempt — его попытка");
  eq(r.body.activeAttempt.answers.length, 1, "s2: его ответы видны только ему");
  eq(r.body.activeAttempt.answers[0].correct, true, "s2: его ответ верный (раскрыт после проверки)");
  r = await api("GET", `${S(cid, n1.id)}/attempts`, { cookie: s1.cookie }, 200, "s1 GET своей истории после появления попытки s2");
  eq(r.body.attempts.length, 5, "s1 по-прежнему видит только свои 5 попыток");
  ok(r.body.attempts.every((a) => a.studentId === s1.id), "s1 история: все попытки принадлежат s1");
  ok(!JSON.stringify(r.body).includes(s2a1.id), "s1 история не содержит id попытки s2");

  // s2 finishes and passes
  r = await api("POST", answerUrl(cid, n1.id, s2a1.id), { cookie: s2.cookie, body: { questionId: SQ[1].id, optionId: s2Correct(1) } }, 200, "s2: отвечает qB верно (последний)");
  eq(r.body.answer.correct, true, "s2 qB: correct=true");
  eq(r.body.progress, { answeredCount: 2, questionCount: 2, score: 2, status: "passed", finished: true, passed: true, passScore: 2, thresholdPercent: 100 }, "s2 после qB: 2 из 2, порог 100, passed");
  eq(r.body.result, { finished: true, status: "passed", passed: true, score: 2, maxScore: 2, passScore: 2, thresholdPercent: 100, scorePercent: 100, reward: { coins: 999, xp: 999, granted: true, alreadyGranted: false } }, "s2: порог 100, passScore=ceil(100*2/100)=2, passed с 2 из 2; награда 999/999 начислена");
  eq((await ledger(s2.id)), [{ reward_kind: "coins", amount: 999, source_id: mat.id }, { reward_kind: "xp", amount: 999, source_id: mat.id }], "ledger s2: coins 999 и xp 999, source_id=materialId");
  s2n2 = await nodeOf(s2, n2.id);
  eq(s2n2.status, "available", "s2: n2 available после подтверждённого n1 и пройденного теста");
  r = await api("POST", startNode(cid, n2.id), { cookie: s2.cookie }, 200, "s2 start n2 после прохождения теста");
  eq(r.body.node.id, n2.id, "s2 start n2 вернул n2");
  eq((await nodeOf(s2, n2.id)).status, "in_progress", "s2: n2 in_progress после start");
  eq((await ledger(s2.id)).length, 2, "ledger s2 не изменился при старте n2");
  await api("POST", answerUrl(cid, n1.id, s2a1.id), { cookie: s2.cookie, body: { questionId: SQ[1].id, optionId: s2Correct(1) } }, 200, "s2 повтор последнего ответа");
  eq((await ledger(s2.id)).length, 2, "ledger s2 не изменился при повторе ответа");

  // teacher history sees both students
  section("История попыток преподавателя: ответы, баллы, время, фильтр по ученику, изоляция");
  r = await api("GET", `${T(cid, n1.id)}/attempts`, { cookie: teacherA }, 200, "teacher GET всей истории n1");
  eq(r.body.courseId, cid, "teacher history: courseId");
  eq(r.body.nodeId, n1.id, "teacher history: nodeId");
  eq(r.body.materialId, mat.id, "teacher history: materialId");
  eq(r.body.attempts.length, 6, "teacher history: 6 попыток (5 у s1 + 1 у s2)");
  eq(r.body.attempts.map((a) => [a.studentId, a.attemptNumber]), [[s2.id, 1], [s1.id, 5], [s1.id, 4], [s1.id, 3], [s1.id, 2], [s1.id, 1]], "teacher history: сортировка от новых, обе работы");
  eq(r.body.attempts[0].studentName, s2.name, "teacher history: studentName у попытки s2");
  eq(r.body.attempts[0].answers.length, 2, "teacher history: у попытки s2 оба ответа");
  eq(r.body.attempts[0].answers[0].prompt, "НОВЫЙ вопрос A", "teacher history: текст вопроса s2");
  eq(r.body.attempts[0].answers[0].correctOptionId, s2Correct(0), "teacher history: correctOptionId у ответа s2");
  eq(r.body.attempts[0].answers[0].selectedOptionId, s2Correct(0), "teacher history: selectedOptionId у ответа s2");
  eq(r.body.attempts[0].answers[0].correct, true, "teacher history: correct=true у ответа s2");
  eq(r.body.attempts[0].status, "passed", "teacher history: статус s2 passed");
  ok(typeof r.body.attempts[0].startedAt === "string" && typeof r.body.attempts[0].completedAt === "string" && typeof r.body.attempts[0].updatedAt === "string", "teacher history: время startedAt/completedAt/updatedAt");
  eq(r.body.attempts[0].score, 2, "teacher history: score s2 = 2");
  eq(r.body.attempts[0].maxScore, 2, "teacher history: maxScore s2 = 2");
  const tAttempt5 = r.body.attempts.find((a) => a.studentId === s1.id && a.attemptNumber === 5);
  eq(tAttempt5.answers.length, 2, "teacher history: у попытки 5 (s1) 2 ответа");
  eq(tAttempt5.answers[0].prompt, "НОВЫЙ вопрос A", "teacher history: попытка 5 на новом материале");
  eq(tAttempt5.answers[1].explanation, "Новое объяснение B", "teacher history: explanation у ответа на qB");
  const tAttempt4 = r.body.attempts.find((a) => a.studentId === s1.id && a.attemptNumber === 4);
  eq(tAttempt4.answers.length, 3, "teacher history: у попытки 4 три ответа");
  eq(tAttempt4.answers[2].prompt, "Что делает console.log?", "teacher history: попытка 4 сохранила старые формулировки");
  eq({ rewardGranted: tAttempt4.rewardGranted, score: tAttempt4.score, maxScore: tAttempt4.maxScore, passScore: tAttempt4.passScore, thresholdPercent: tAttempt4.thresholdPercent }, { rewardGranted: false, score: 2, maxScore: 3, passScore: 2, thresholdPercent: 60 }, "teacher history: попытка 4 — passed 2/3 по старому порогу 60, rewardGranted=false (награда уже была)");
  r = await api("GET", `${T(cid, n1.id)}/attempts?studentId=${s1.id}`, { cookie: teacherA }, 200, "teacher history: фильтр studentId=s1");
  eq(r.body.attempts.length, 5, "фильтр s1: 5 попыток");
  ok(r.body.attempts.every((a) => a.studentId === s1.id), "фильтр s1: только попытки s1");
  r = await api("GET", `${T(cid, n1.id)}/attempts?studentId=${s2.id}`, { cookie: teacherA }, 200, "teacher history: фильтр studentId=s2");
  eq(r.body.attempts.length, 1, "фильтр s2: 1 попытка");
  eq(r.body.attempts[0].studentId, s2.id, "фильтр s2: только s2");
  r = await api("GET", `${T(cid, n1.id)}/attempts?studentId=${s3.id}`, { cookie: teacherA }, 200, "teacher history: фильтр по ученику без попыток");
  eq(r.body.attempts, [], "s3 попыток не делал — пусто");
  await api("GET", `${T(cid, n1.id)}/attempts?studentId=not-a-uuid`, { cookie: teacherA }, 400, "teacher history: некорректный studentId → 400", "VALIDATION_ERROR");
  await api("GET", `${T(cid, n1.id)}/attempts?studentId=${s1.id}`, { cookie: teacherB }, 404, "teacher history s1: чужой преподаватель → 404", "NOT_FOUND");
  r = await api("GET", `${T(cid, n2.id)}/attempts`, { cookie: teacherA }, 200, "teacher history узла без материала");
  eq(r.body, { courseId: cid, nodeId: n2.id, materialId: null, attempts: [] }, "teacher history без материала: materialId=null, attempts=[]");

  // ------------------------------------------------------------------ draft material on n3
  section("Черновик материала: виден преподавателю, ученику недоступен; обязательность не действует");
  const matDraft = { title: "Черновик", blocks: [{ id: "d-text", type: "text", text: "Черновик теории." }], questions: [{ prompt: "Черновой вопрос", explanation: "Черновое объяснение", options: [{ text: "Да", isCorrect: true }, { text: "Нет" }] }], isPublished: false };
  r = await api("PUT", T(cid, n3.id), { cookie: teacherA, body: matDraft }, 200, "преподаватель создаёт черновик на n3");
  const draft = r.body.material;
  eq({ revision: draft.revision, title: draft.title, isPublished: draft.isPublished, requiredForProgression: draft.requiredForProgression, thresholdPercent: draft.thresholdPercent, passScore: draft.passScore, rewardCoins: draft.rewardCoins, rewardXp: draft.rewardXp }, { revision: 1, title: "Черновик", isPublished: false, requiredForProgression: true, thresholdPercent: 70, passScore: 1, rewardCoins: 10, rewardXp: 10 }, "черновик: значения по умолчанию, isPublished=false");
  eq(draft.sections, [{ id: "section-1", title: "Черновик", blockIds: ["d-text"] }], "черновик: авто-раздел с названием материала");
  r = await api("GET", T(cid, n3.id), { cookie: teacherA }, 200, "teacher GET черновика");
  eq({ id: r.body.material.id, isPublished: r.body.material.isPublished, questions: r.body.material.questions.length }, { id: draft.id, isPublished: false, questions: 1 }, "teacher видит черновик с ответами");
  eq(r.body.material.questions[0].correctOptionId, draft.questions[0].correctOptionId, "teacher видит correctOptionId черновика");
  await api("GET", S(cid, n3.id), { cookie: s1.cookie }, 404, "s1 GET черновика → 404", "THEORY_NOT_FOUND");
  await api("GET", `${S(cid, n3.id)}/attempts`, { cookie: s1.cookie }, 404, "s1 история черновика → 404", "THEORY_NOT_FOUND");
  await api("POST", `${S(cid, n3.id)}/attempts`, { cookie: s1.cookie }, 409, "s1 старт черновика → 409", "THEORY_NOT_PUBLISHED");
  await api("POST", `${S(cid, n3.id)}/progress`, { cookie: s1.cookie, body: { sectionId: "section-1" } }, 409, "s1 progress по черновику → 409", "THEORY_NOT_PUBLISHED");
  s1n3 = await nodeOf(s1, n3.id);
  eq(s1n3.status, "available", "s1: n3 available (n1 завершён преподавателем и тест пройден)");
  eq(s1n3.theory, { materialId: draft.id, isPublished: false, requiredForProgression: true, testPassed: false, passedAt: null, attemptsCount: 0, gatingActive: false }, "s1 view: n3.theory — isPublished=false, gatingActive=false");
  r = await api("GET", `${T(cid, n3.id)}/attempts`, { cookie: teacherA }, 200, "teacher history черновика");
  eq(r.body, { courseId: cid, nodeId: n3.id, materialId: draft.id, attempts: [] }, "teacher history черновика: materialId=draft.id, attempts=[]");
  await api("PUT", T(cid, n3.id), { cookie: teacherB, body: matDraft }, 404, "чужой преподаватель PUT черновика → 404", "NOT_FOUND");
  eq((await pool.query("SELECT count(*)::int AS c FROM learning_theory_attempts WHERE material_id=$1", [draft.id])).rows[0].c, 0, "по черновику попыток нет");

  // ------------------------------------------------------------------ old course flow
  section("Старый курс без материалов: поведение и форма ответов не изменились");
  let oldView = (await api("GET", `/api/v1/me/courses/${oldCourse.id}`, { cookie: s3.cookie }, 200, "s3: studentCourseView старого курса")).body;
  eq(oldView.nodes.length, 1, "старый курс: 1 узел");
  let oNode = oldView.nodes[0];
  eq(oNode.id, o1.id, "старый курс: узел o1");
  eq(oNode.status, "available", "старый курс: o1 available");
  ok(!("theory" in oNode), "старый курс: у узла нет ключа theory");
  eq(Object.keys(oNode).sort(), ["courseId", "createdAt", "description", "id", "kind", "position", "prerequisiteNodeIds", "progress", "requiredLevel", "revision", "status", "title", "updatedAt", "bossConfig"].sort(), "старый курс: набор полей узла прежний (без theory)");
  await api("GET", T(oldCourse.id, o1.id), { cookie: teacherA }, 200, "teacher GET материала старого узла");
  r = await api("GET", T(oldCourse.id, o1.id), { cookie: teacherA }, 200, "teacher GET материала старого узла (повтор)");
  eq(r.body.material, null, "старый узел: материала нет");
  await api("GET", S(oldCourse.id, o1.id), { cookie: s3.cookie }, 404, "s3 GET теории старого узла → 404", "THEORY_NOT_FOUND");
  await api("GET", `${S(oldCourse.id, o1.id)}/attempts`, { cookie: s3.cookie }, 404, "s3 история старого узла → 404", "THEORY_NOT_FOUND");
  await api("POST", `${S(oldCourse.id, o1.id)}/attempts`, { cookie: s3.cookie }, 404, "s3 старт попытки на старом узле → 404", "THEORY_NOT_FOUND");
  await api("POST", `${S(oldCourse.id, o1.id)}/progress`, { cookie: s3.cookie, body: { sectionId: "section-1" } }, 404, "s3 progress на старом узле → 404", "THEORY_NOT_FOUND");
  r = await api("GET", `${T(oldCourse.id, o1.id)}/attempts`, { cookie: teacherA }, 200, "teacher history старого узла");
  eq(r.body.attempts, [], "старый узел: history пуста");
  const idemKey = `s55-old-start-${suffix}`;
  r = await api("POST", startNode(oldCourse.id, o1.id), { cookie: s3.cookie, key: idemKey }, 200, "s3 start старого узла o1 (как раньше)");
  eq(r.body.node.id, o1.id, "старый start вернул узел");
  eq(r.body.node.status, "in_progress", "старый start: узел in_progress");
  r = await api("POST", startNode(oldCourse.id, o1.id), { cookie: s3.cookie, key: idemKey }, 200, "s3 повтор start с тем же idempotency-key");
  eq(r.body.node.id, o1.id, "старый start: идемпотентный повтор вернул тот же узел (форма ответа как раньше, без нового поля replayed)");
  eq((await pool.query("SELECT count(*)::int AS c FROM course_node_progress WHERE student_id=$1 AND node_id=$2", [s3.id, o1.id])).rows[0].c, 1, "старый start: повтор не создал дубликат прогресса");
  oldView = (await api("GET", `/api/v1/me/courses/${oldCourse.id}`, { cookie: s3.cookie }, 200, "s3: view старого курса после start")).body;
  eq(oldView.nodes[0].status, "in_progress", "старый курс: o1 in_progress");
  eq(oldView.completedCount, 0, "старый курс: completedCount=0");
  eq(oldView.total, 1, "старый курс: total=1");
  await api("PUT", `/api/v1/courses/${oldCourse.id}/students/${s3.id}/progress/${o1.id}`, { cookie: teacherA, body: { status: "completed" } }, 200, "преподаватель завершает старый урок o1 для s3");
  oldView = (await api("GET", `/api/v1/me/courses/${oldCourse.id}`, { cookie: s3.cookie }, 200, "s3: view старого курса после подтверждения")).body;
  eq(oldView.nodes[0].status, "completed", "старый курс: o1 completed");
  eq(oldView.completedCount, 1, "старый курс: completedCount=1");
  ok(typeof oldView.nodes[0].progress.completedAt === "string", "старый курс: completedAt заполнен");
  eq((await pool.query("SELECT count(*)::int AS c FROM learning_theory_progress WHERE student_id=$1", [s3.id])).rows[0].c, 0, "старый курс: theory-прогресса нет");
  eq((await pool.query("SELECT count(*)::int AS c FROM learning_theory_attempts WHERE student_id=$1", [s3.id])).rows[0].c, 0, "старый курс: theory-попыток нет");
  await api("GET", T(cid, n2.id), { cookie: teacherA }, 200, "teacher GET материала n2 (без материала)");
  r = await req("GET", T(cid, n2.id), { cookie: teacherA });
  eq(r.body.material, null, "n2: материала нет");

  // ------------------------------------------------------------------ DB constraints
  section("Ограничения целостности БД (триггеры и индексы)");
  const client = await pool.connect();
  try {
    async function dbError(sql, params, label) {
      let err = null;
      try { await client.query(sql, params); } catch (e) { err = e; }
      ok(Boolean(err), `${label} → ошибка БД`);
      return err;
    }
    await dbError("UPDATE learning_theory_answers SET is_correct=true WHERE attempt_id=$1", [a1.id], "UPDATE ответа запрещён (append-only)");
    await dbError("DELETE FROM learning_theory_answers WHERE attempt_id=$1", [a1.id], "DELETE ответа запрещён");
    await dbError("UPDATE learning_theory_attempts SET questions_snapshot='[]'::jsonb WHERE id=$1", [a1.id], "изменение questions_snapshot попытки запрещено");
    await dbError("UPDATE learning_theory_attempts SET threshold_percent=1, pass_score=1 WHERE id=$1", [a1.id], "изменение порога попытки запрещено");
    await dbError("UPDATE learning_theory_attempts SET status='passed' WHERE id=$1", [a1.id], "изменение терминального статуса попытки запрещено");
    await dbError("DELETE FROM learning_theory_attempts WHERE id=$1", [a1.id], "DELETE попытки запрещён");
    await dbError("UPDATE learning_theory_materials SET blocks='[{\"id\":\"x\",\"type\":\"image\",\"url\":\"https://example.test/x.png\"}]'::jsonb WHERE id=$1", [mat.id], "невалидные blocks материала отклонены триггером");
    await dbError("UPDATE learning_theory_materials SET sections='[]'::jsonb WHERE id=$1", [mat.id], "пустые sections материала отклонены триггером");
    const matAfter = (await client.query("SELECT revision, is_published FROM learning_theory_materials WHERE id=$1", [mat.id])).rows[0];
    eq({ revision: matAfter.revision, is_published: matAfter.is_published }, { revision: 6, is_published: true }, "материал не изменён неудачными UPDATE");
    const curQId = (await client.query("SELECT id FROM learning_theory_questions WHERE material_id=$1 AND position=1", [mat.id])).rows[0].id;
    const curQOpts = (await client.query("SELECT id, is_correct FROM learning_theory_options WHERE question_id=$1 ORDER BY position", [curQId])).rows;
    const curCorrectId = curQOpts.find((o) => o.is_correct).id;
    const curWrongId = curQOpts.find((o) => !o.is_correct).id;
    const qCorrectCount = (await client.query("SELECT count(*) FILTER (WHERE is_correct)::int AS corr, count(*)::int AS total FROM learning_theory_options WHERE question_id=$1", [curQId])).rows[0];
    eq(qCorrectCount, { corr: 1, total: 2 }, "у вопроса NQ[0] в БД один правильный из двух");
    const dupErr = await dbError("UPDATE learning_theory_options SET is_correct=true WHERE question_id=$1", [curQId], "второй правильный вариант отклонён уникальным индексом");
    eq(dupErr?.code, "23505", "второй правильный: код 23505 (one_correct)");
    // отложенная проверка «ровно один правильный»: снять флаг в транзакции → COMMIT должен упасть
    await client.query("BEGIN");
    await client.query("UPDATE learning_theory_options SET is_correct=false WHERE id=$1", [curCorrectId]);
    let commitErr = null;
    try { await client.query("COMMIT"); } catch (e) { commitErr = e; await client.query("ROLLBACK").catch(() => {}); }
    ok(Boolean(commitErr), "отложенный триггер: вопрос без правильного варианта отклонён при COMMIT");
    eq((await client.query("SELECT count(*) FILTER (WHERE is_correct)::int AS corr FROM learning_theory_options WHERE question_id=$1", [curQId])).rows[0].corr, 1, "после отката у NQ[0] снова один правильный");
    // отложенная проверка количества вопросов: добавить шестой вопрос в материал с 5 вопросами нельзя
    await client.query("BEGIN");
    let insertErr2 = null;
    try { await client.query("INSERT INTO learning_theory_questions(id, material_id, position, prompt) VALUES($1, $2, 6, 'Лишний вопрос')", [randomUUID(), mat.id]); await client.query("COMMIT"); } catch (e) { insertErr2 = e; await client.query("ROLLBACK").catch(() => {}); }
    ok(Boolean(insertErr2), "добавление 6-го вопроса в материал с 2 вопросами отклонено (CHECK position 1..5)");
    eq(insertErr2?.code, "23514", "6-й вопрос: код 23514 (нарушение CHECK)");
    // удалить вариант до одного нельзя
    const optionToDelete = curWrongId;
    await client.query("BEGIN");
    await client.query("DELETE FROM learning_theory_options WHERE id=$1", [optionToDelete]);
    let commitErr3 = null;
    try { await client.query("COMMIT"); } catch (e) { commitErr3 = e; await client.query("ROLLBACK").catch(() => {}); }
    ok(Boolean(commitErr3), "удаление варианта до 1 в вопросе отклонено отложенным триггером");
    eq((await client.query("SELECT count(*)::int AS c FROM learning_theory_options WHERE question_id=$1", [curQId])).rows[0].c, 2, "после отката у NQ[0] снова 2 варианта");
    // FK/уникальность: material привязан к узлу уникально; попытки не удаляются каскадом при удалении материала
    await dbError("DELETE FROM learning_theory_materials WHERE id=$1", [mat.id], "DELETE материала с попытками запрещён (RESTRICT)");
    const dupMatErr = await dbError("INSERT INTO learning_theory_materials(id, course_node_id, title, blocks, sections) VALUES($1, $2, 'Дубль', '[{\"id\":\"x\",\"type\":\"text\",\"text\":\"t\"}]'::jsonb, '[{\"id\":\"s\",\"title\":\"S\",\"blockIds\":[\"x\"]}]'::jsonb)", [randomUUID(), n1.id], "повторный материал на тот же узел отклонён (UNIQUE course_node_id)");
    eq(dupMatErr?.code, "23505", "повторный материал: код 23505");
  } finally { client.release(); }

  section("Итоговые проверки ledger и истории");
  eq((await ledger(s1.id)), [{ reward_kind: "coins", amount: 25, source_id: mat.id }, { reward_kind: "xp", amount: 15, source_id: mat.id }], "итог ledger s1: ровно 2 строки 25/15");
  eq((await ledger(s2.id)), [{ reward_kind: "coins", amount: 999, source_id: mat.id }, { reward_kind: "xp", amount: 999, source_id: mat.id }], "итог ledger s2: ровно 2 строки 999/999");
  eq((await pool.query("SELECT count(*)::int AS c FROM learning_reward_transactions WHERE source='theory_test' AND (student_id=$1 OR student_id=$2)", [s1.id, s2.id])).rows[0].c, 4, "всего theory_test-транзакций: 4");
  const attemptsTotal = (await pool.query("SELECT count(*)::int AS c FROM learning_theory_attempts WHERE student_id IN ($1,$2,$3)", [s1.id, s2.id, s3.id])).rows[0].c;
  eq(attemptsTotal, 6, "всего попыток в БД: 6 (5 у s1 + 1 у s2), история не перезаписывается");
  const answersTotal = (await pool.query("SELECT count(*)::int AS c FROM learning_theory_answers a JOIN learning_theory_attempts t ON t.id=a.attempt_id WHERE t.student_id IN ($1,$2,$3)", [s1.id, s2.id, s3.id])).rows[0].c;
  eq(answersTotal, 16, "всего ответов в БД: 16 (3+3+3+3+2 у s1, 2 у s2)");
  eq((await pool.query("SELECT count(*)::int AS c FROM learning_theory_attempts WHERE student_id=$1 AND status='in_progress'", [s1.id])).rows[0].c, 0, "у s1 нет незавершённых попыток");
  eq((await pool.query("SELECT count(*)::int AS c FROM learning_theory_attempts WHERE student_id=$1 AND status='in_progress'", [s2.id])).rows[0].c, 0, "у s2 нет незавершённых попыток");
}

try {
  await main();
} catch (error) {
  failures.push(`Исключение: ${error?.stack ?? error}`);
  console.error("\nUNEXPECTED ERROR:", error?.stack ?? error);
} finally {
  await pool.end().catch(() => {});
}
console.log(`\n========== ИТОГ: ${passed} проверок пройдено, ${failures.length} провалено ==========`);
if (failures.length) { console.error("ПРОВАЛЕНО:"); for (const f of failures) console.error(" - " + f); process.exitCode = 1; }
