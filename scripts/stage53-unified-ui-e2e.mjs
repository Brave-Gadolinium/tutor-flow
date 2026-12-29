// T16 (Stage 53): единый длинный Chromium UI-сценарий teacher+student на ОДНОЙ свежей синтетической PostgreSQL БД.
// Пароль преподавателя передаётся только через env T16_PASSWORD; cookie, пароли и токены приглашений не печатаются.
// Запуск: T16_PASSWORD=<bootstrap-пароль> TUTOR_WEB_URL=http://127.0.0.1:5183 node scripts/stage53-unified-ui-e2e.mjs
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";

const BASE = process.env.TUTOR_WEB_URL ?? "http://127.0.0.1:5183";
const API = BASE;
const PASS = process.env.T16_PASSWORD;
assert.ok(PASS && PASS.length >= 12, "T16_PASSWORD required (min 12 chars)");
const teacher = process.env.T16_TEACHER_EMAIL ?? "stage53.teacher@example.test";
const REPORT = "docs/rewrite/checks/stage53";
const startedAt = new Date().toISOString();
await mkdir(REPORT + "/shots", { recursive: true });

let passes = 0, checks = 0;
const milestones = [], screenshots = [];
const pass = m => { passes++; milestones.push(m); console.log("PASS " + m); };
const ok = (v, m) => { assert.ok(v, m); checks++; };
const eq = (a, b, m) => { assert.deepEqual(a, b, m); checks++; };
const compact = s => s.replace(/\s+/g, " ").trim();
const sha256 = b => createHash("sha256").update(b).digest("hex");

async function api(method, path, body, cookie, key) {
  const r = await fetch(API + path, { method, headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(key ? { "x-idempotency-key": key } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const t = await r.text(); let d; try { d = t ? JSON.parse(t) : null; } catch { d = t; }
  return { status: r.status, body: d, text: t, cookie: (r.headers.getSetCookie?.()[0] ?? r.headers.get("set-cookie"))?.split(";")[0] ?? null };
}
async function raw(path, cookie) {
  const r = await fetch(API + path, { headers: cookie ? { Cookie: cookie } : {} });
  return { status: r.status, buffer: Buffer.from(await r.arrayBuffer()), headers: r.headers };
}
const ERROR_CODES = { 401: "UNAUTHENTICATED", 403: "FORBIDDEN", 404: "NOT_FOUND" };

let browser, page, sp, teacherCtx, studentCtx;
try {
  // ── 1. Синтетические данные и подготовка курса/босса через API (пользовательские действия ДЗ/босс/магазин — только через UI) ──
  const suffix = randomUUID().slice(0, 8);
  const studentEmail = `stage53.student.${suffix}@example.test`, studentPass = `Ui-${randomUUID()}-Pass!`;
  const teacherLogin = await api("POST", "/api/v1/auth/login", { email: teacher, password: PASS });
  eq(teacherLogin.status, 200, "bootstrap teacher logs in via API");
  const tcookie = teacherLogin.cookie; ok(!!tcookie, "teacher session cookie received");
  const created = await api("POST", "/api/v1/students", { name: `Ученик T16 ${suffix}`, contacts: "@stage53-student", defaultHourlyRate: 1000, invitationEmail: studentEmail }, tcookie);
  eq(created.status, 201, "main synthetic student created");
  const sid = created.body.student.id; ok(!!sid, "main student id received");
  const inviteToken = new URL("http://x" + created.body.invitation.path).searchParams.get("token");
  ok(!!inviteToken, "invitation token extracted (never logged)");
  eq((await api("POST", "/api/v1/auth/accept-invite", { token: inviteToken, password: studentPass })).status, 200, "main student accepts invitation");
  const course = await api("POST", "/api/v1/courses", { title: `Курс T16 ${suffix}`, description: "Синтетический курс единого UI-сценария T16" }, tcookie, `${suffix}-course`);
  eq(course.status, 201, "synthetic course created"); const cid = course.body.course.id;
  const root = await api("POST", `/api/v1/courses/${cid}/nodes`, { title: `Старт T16 ${suffix}`, kind: "lesson", position: 1 }, tcookie, `${suffix}-root`);
  eq(root.status, 201, "root lesson node created"); const rootId = root.body.node.id;
  const bossTitle = `Босс T16 ${suffix}`;
  const bossCfg = { attemptsAllowed: 3, reward: { low: 10, standard: 15, high: 20 }, xp: { low: 5, standard: 8, high: 12 } };
  const boss = await api("POST", `/api/v1/courses/${cid}/nodes`, { title: bossTitle, kind: "boss", position: 2, prerequisiteNodeIds: [rootId], bossConfig: bossCfg }, tcookie, `${suffix}-boss`);
  eq(boss.status, 201, "boss node created"); const nodeId = boss.body.node.id;
  const courseView = await api("GET", `/api/v1/courses/${cid}`, undefined, tcookie);
  eq((await api("PUT", `/api/v1/courses/${cid}/students/${sid}`, { expectedRevision: courseView.body.course.revision }, tcookie, `${suffix}-assign`)).status, 200, "course assigned to main student");
  eq((await api("PUT", `/api/v1/courses/${cid}/students/${sid}/progress/${rootId}`, { status: "completed" }, tcookie)).status, 200, "root lesson completed to unlock the boss");

  // Чужой ученик того же преподавателя — только изоляционный фикстур для 404-проверок.
  const otherEmail = `stage53.foreign.${suffix}@example.test`, otherPass = `Other-${randomUUID()}-Pass!`;
  const otherCreated = await api("POST", "/api/v1/students", { name: `Чужой ученик T16 ${suffix}`, contacts: "@stage53-foreign", defaultHourlyRate: 1000, invitationEmail: otherEmail }, tcookie);
  eq(otherCreated.status, 201, "foreign synthetic student created"); const otherSid = otherCreated.body.student.id;
  const otherToken = new URL("http://x" + otherCreated.body.invitation.path).searchParams.get("token");
  eq((await api("POST", "/api/v1/auth/accept-invite", { token: otherToken, password: otherPass })).status, 200, "foreign student accepts invitation");
  const otherLogin = await api("POST", "/api/v1/auth/login", { email: otherEmail, password: otherPass });
  eq(otherLogin.status, 200, "foreign student logs in via API for isolation checks"); const otherCookie = otherLogin.cookie; ok(!!otherCookie, "foreign student session cookie received");
  const foreignTxt = Buffer.from("Чужой ответ, не предназначенный основному ученику.\n", "utf8");
  const foreignHw = await api("POST", "/api/v1/homework/assignments", { studentId: otherSid, title: `Изоляционный фикстур T16 ${suffix}`, description: "Изоляционный фикстур T16" }, tcookie);
  eq(foreignHw.status, 201, "foreign homework assignment created"); const otherAid = foreignHw.body.assignment.id;
  const foreignSubmit = await api("POST", `/api/v1/me/homework/${otherAid}/submit`, { submissionText: "Чужой ответ", expectedRevision: 0, attachments: [{ name: "чужое.txt", mimeType: "text/plain", dataBase64: foreignTxt.toString("base64") }] }, otherCookie);
  eq(foreignSubmit.status, 201, "foreign student submits own homework with attachment via API"); const otherAttId = foreignSubmit.body.submissions[0].attachments[0].id;
  pass("API-подготовка: один преподаватель, основной ученик, курс с root и боссом, а также чужой ученик для 404-проверок");

  // ── 2. Браузерные контексты ──
  browser = await chromium.launch({ headless: true });
  teacherCtx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: "Europe/Moscow", acceptDownloads: true });
  page = await teacherCtx.newPage();
  const errors = []; page.on("pageerror", e => errors.push(String(e))); page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  studentCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "Europe/Moscow", acceptDownloads: true });
  sp = await studentCtx.newPage();
  const serrors = []; sp.on("pageerror", e => serrors.push(String(e))); sp.on("console", m => { if (m.type() === "error") serrors.push(m.text()); });
  async function loginPage(p, email, password) { await p.goto(BASE + "/login"); await p.getByLabel("Почта").fill(email); await p.getByLabel("Пароль").fill(password); await p.getByRole("button", { name: "Войти" }).click(); await p.waitForURL(/\/app\/(teacher|student)/); }
  async function shot(p, name) { await p.evaluate(() => window.scrollTo(0, 0)).catch(() => {}); await p.waitForTimeout(180); await p.screenshot({ path: `${REPORT}/shots/${name}.png`, fullPage: true }); screenshots.push(name + ".png"); }

  // ── 3. Преподаватель: вход через UI и выдача ДЗ через форму ──
  await loginPage(page, teacher, PASS);
  ok(page.url().includes("/app/teacher"), "teacher UI lands in the teacher area");
  await page.getByRole("link", { name: /Домашние задания/ }).first().click();
  await page.waitForURL(/\/app\/teacher\/homework/);
  await page.getByRole("heading", { name: "Домашние задания", exact: true }).waitFor();
  eq(await page.locator('a[href="/app/teacher/homework"]').first().getAttribute("aria-current"), "page", "teacher homework nav is active");
  const title = `ДЗ T16 ${suffix}`, returnComment = "Добавьте второй способ решения.", reviewComment = "Отлично, оба способа верны.";
  await page.locator("#hw-student").selectOption(sid);
  await page.locator("#hw-title").fill(title);
  await page.locator("#hw-desc").fill("Синтетическое задание T16: решите задачу и приложите файлы решения.");
  await page.getByRole("button", { name: "Назначить задание" }).click();
  await page.locator(".tf-alert").filter({ hasText: "Задание сохранено на сервере" }).waitFor();
  await page.locator(".tf-hw-detail-head").getByRole("heading", { name: title }).waitFor();
  ok(compact(await page.locator(".tf-hw-list").innerText()).includes(title), "new assignment appears in the teacher list");
  ok(compact(await page.locator(".tf-hw-detail-head").innerText()).includes("Назначено"), "created assignment is in 'Назначено' status");
  await shot(page, "01-teacher-homework-assigned-1440");
  const list = await api("GET", `/api/v1/homework/assignments?studentId=${sid}`, undefined, tcookie);
  eq(list.status, 200, "teacher reads homework list");
  const createdAssignment = list.body.assignments.find(a => a.title === title);
  ok(createdAssignment && createdAssignment.id, "assignment created via the UI form is persisted");
  eq(createdAssignment.studentId, sid, "UI-created assignment belongs to the main student");
  const aid = createdAssignment.id;
  pass("UI: преподаватель вошёл и выдал ДЗ через форму; задание появилось в списке и карточке");

  // ── 4. Ученик: вход через UI, ревизия 1 с валидными файлами из памяти ──
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2n0IAAAAASUVORK5CYII=", "base64");
  const txt = Buffer.from("Моё решение: 2 + 2 = 4\n", "utf8");
  const txt2 = Buffer.from("Доработка: второй способ — по числовой прямой.\n", "utf8");
  await loginPage(sp, studentEmail, studentPass);
  ok(sp.url().includes("/app/student"), "student UI lands in the student area");
  await sp.goto(BASE + "/app/student/homework");
  await sp.getByRole("heading", { name: "Домашние задания", exact: true }).waitFor();
  eq(await sp.locator('a[href="/app/student/homework"]').first().getAttribute("aria-current"), "page", "student homework nav is active");
  await sp.locator(".tf-hw-list-item").filter({ hasText: title }).waitFor();
  await sp.locator(".tf-hw-list-item").filter({ hasText: title }).click();
  await sp.locator("#hw-text").waitFor();
  ok(compact(await sp.locator(".tf-hw-detail-head").innerText()).includes("Назначено"), "student sees the freshly assigned homework");
  await sp.getByRole("button", { name: "Отправить ревизию" }).click();
  await sp.getByRole("alert").filter({ hasText: "Добавьте текст ответа" }).waitFor();
  eq(await sp.locator(".tf-hw-revision").count(), 0, "empty submit is rejected by the client and creates no revision");
  await sp.locator("#hw-text").fill("Решение во вложении, ответ 4.");
  await sp.locator("#hw-files").setInputFiles([{ name: "решение.png", mimeType: "image/png", buffer: png }, { name: "пояснение.txt", mimeType: "text/plain", buffer: txt }]);
  await sp.getByRole("button", { name: "Отправить ревизию" }).click();
  await sp.locator(".tf-alert").filter({ hasText: "Ревизия 1 отправлена на проверку" }).waitFor();
  await sp.waitForFunction(() => document.querySelectorAll(".tf-hw-revision").length === 1);
  ok(compact(await sp.locator(".tf-hw-detail-head").innerText()).includes("Сдано на проверку"), "student sees 'Сдано на проверку' after submit");
  const sAll1 = compact(await sp.locator(".tf-hw-detail").innerText());
  ok(sAll1.includes("Решение во вложении") && sAll1.includes("решение.png") && sAll1.includes("пояснение.txt"), "revision 1 shows the answer text and both attachment names");
  await shot(sp, "02-student-revision1-390");
  pass("UI: ученик вошёл и отправил ревизию 1 с текстом и двумя валидными файлами (png + txt из памяти)");

  // ── 5. Преподаватель: видит ревизию 1, скачивает вложения, возвращает на доработку ──
  await page.reload();
  await page.getByRole("heading", { name: "Домашние задания", exact: true }).waitFor();
  await page.locator(".tf-hw-list-item").filter({ hasText: title }).click();
  await page.locator(".tf-hw-revision").filter({ hasText: "Ревизия 1" }).waitFor();
  ok(compact(await page.locator(".tf-hw-detail-head").innerText()).includes("Сдано на проверку"), "teacher sees the submitted status after reload");
  eq(await page.locator(".tf-hw-download").allTextContents(), ["решение.png", "пояснение.txt"], "teacher sees both attachment names in order");
  for (const [i, expected] of [[0, png], [1, txt]]) {
    const href = await page.locator(".tf-hw-download").nth(i).getAttribute("href");
    ok(!!href && href.startsWith("/api/v1/homework/attachments/"), `teacher download link ${i} points to the authorized endpoint`);
    const r = await teacherCtx.request.get(BASE + href);
    eq(r.status(), 200, `teacher downloads attachment ${i} from the UI link`);
    ok((r.headers()["content-disposition"] ?? "").includes("attachment"), `teacher download ${i} is served as attachment`);
    eq(sha256(Buffer.from(await r.body())), sha256(expected), `teacher download ${i} bytes equal the synthetic original`);
  }
  await page.locator("#hw-comment").fill(returnComment);
  await page.getByRole("button", { name: "Вернуть на доработку" }).click();
  await page.locator(".tf-alert").filter({ hasText: "Работа возвращена ученику на доработку" }).waitFor();
  await page.locator(".tf-hw-detail-head").filter({ hasText: "Возвращено на доработку" }).waitFor();
  eq(await page.locator(".tf-hw-revision").count(), 1, "return keeps a single revision");
  ok(compact(await page.locator(".tf-hw-revision").first().innerText()).includes(returnComment), "return comment is shown in the revision history");
  await shot(page, "03-teacher-returned-1440");
  pass("UI: преподаватель увидел ревизию 1, скачал оба вложения (байты совпали) и вернул работу с комментарием");

  // ── 6. Ученик: видит возврат, отправляет ревизию 2 с доработкой ──
  await sp.reload();
  await sp.getByRole("heading", { name: "Домашние задания", exact: true }).waitFor();
  await sp.locator(".tf-hw-list-item").filter({ hasText: title }).click();
  await sp.locator("#hw-text").waitFor();
  ok(compact(await sp.locator(".tf-hw-revision").first().innerText()).includes(returnComment), "student sees the teacher return comment after reload");
  await sp.locator("#hw-text").fill("Другой способ: 2 + 2 = 4 по числовой прямой.");
  await sp.locator("#hw-files").setInputFiles([{ name: "доработка.txt", mimeType: "text/plain", buffer: txt2 }]);
  await sp.getByRole("button", { name: "Отправить ревизию" }).click();
  await sp.locator(".tf-alert").filter({ hasText: "Ревизия 2 отправлена на проверку" }).waitFor();
  await sp.waitForFunction(() => document.querySelectorAll(".tf-hw-revision").length === 2);
  ok(compact(await sp.locator(".tf-hw-detail-head").innerText()).includes("Сдано на проверку"), "student sees resubmitted work under review");
  const sRev2Text = compact(await sp.locator(".tf-hw-revision").first().innerText());
  ok(sRev2Text.includes("по числовой прямой") && sRev2Text.includes("доработка.txt"), "revision 2 shows the new answer and the new attachment");
  const sRev1Text = compact(await sp.locator(".tf-hw-revision").nth(1).innerText());
  ok(sRev1Text.includes("Ревизия 1") && sRev1Text.includes("решение.png") && sRev1Text.includes("пояснение.txt") && sRev1Text.includes("Решение во вложении"), "revision 1 and its files are preserved");
  await shot(sp, "04-student-revision2-390");
  pass("UI: ученик увидел комментарий возврата и отправил ревизию 2 с доработкой; ревизия 1 и её файлы сохранены");

  // ── 7. Преподаватель: проверка ревизии 2 (high) через UI ──
  await page.reload();
  await page.getByRole("heading", { name: "Домашние задания", exact: true }).waitFor();
  await page.locator(".tf-hw-list-item").filter({ hasText: title }).click();
  await page.locator(".tf-hw-revision").filter({ hasText: "Ревизия 2" }).waitFor();
  await page.locator(".tf-hw-revision").filter({ hasText: "Ревизия 1" }).waitFor();
  eq(await page.locator(".tf-hw-revision").count(), 2, "teacher sees both revisions");
  eq(await page.locator(".tf-hw-download").allTextContents(), ["доработка.txt", "решение.png", "пояснение.txt"], "teacher sees all three stored attachments across revisions");
  await page.locator("#hw-tier").selectOption("high");
  await page.locator("#hw-comment").fill(reviewComment);
  await page.getByRole("button", { name: "Проверить и начислить награду" }).click();
  await page.locator(".tf-alert").filter({ hasText: "Работа проверена. Награда записана в журнал один раз за ревизию" }).waitFor();
  await page.locator(".tf-hw-detail-head").filter({ hasText: "Проверено" }).waitFor();
  ok(compact(await page.locator(".tf-hw-detail-head").innerText()).includes("Проверено"), "teacher sees the reviewed status");
  const reviewedText = compact(await page.locator(".tf-hw-revision").first().innerText());
  ok(reviewedText.includes(reviewComment) && reviewedText.includes("40 монет") && reviewedText.includes("30 XP"), "review shows the comment and the high-tier reward 40 coins / 30 XP");
  await shot(page, "05-teacher-review-1440");
  let rewards = await api("GET", `/api/v1/learning/students/${sid}/rewards`, undefined, tcookie);
  eq(rewards.status, 200, "teacher reads rewards after review");
  eq(rewards.body.balance.coins, 50, "coins after homework: high 40 + first_homework 10");
  eq(rewards.body.balance.xp, 40, "xp after homework: high 30 + first_homework 10");
  eq(rewards.body.transactions.length, 4, "homework high + first_homework achievement produce four ledger rows");
  eq(rewards.body.transactions.filter(t => t.source === "homework").length, 2, "homework base reward rows are issued once");
  eq(rewards.body.transactions.filter(t => t.source === "achievement").length, 2, "first_homework achievement rows are issued once");
  eq(rewards.body.achievements.filter(a => a.unlockedAt).map(a => a.code), ["first_homework"], "only first_homework is unlocked so far");
  pass("UI: преподаватель проверил ревизию 2 (high): 40 монет + 30 XP и достижение first_homework начислены один раз");

  // ── 8. Преподаватель: босс — неудачная попытка и победа с бонусом через UI ──
  await page.getByRole("link", { name: /Босс и магазин/ }).first().click();
  await page.waitForURL(/\/app\/teacher\/shop/);
  await page.getByRole("heading", { name: "Босс и магазин", exact: true }).waitFor();
  eq(await page.locator('a[href="/app/teacher/shop"]').first().getAttribute("aria-current"), "page", "teacher shop nav is active");
  await page.locator("#boss-student").selectOption(sid);
  const bossRow = page.locator(`[data-testid="boss-row-${nodeId}"]`);
  await bossRow.waitFor();
  let bossRowText = compact(await bossRow.innerText());
  ok(bossRowText.includes("Доступен") && bossRowText.includes("Попыток: 0"), "fresh boss is available with zero attempts");
  await bossRow.getByRole("button", { name: "Не пройдена", exact: true }).click();
  await page.locator(".tf-alert").filter({ hasText: /Попытка №1/ }).waitFor();
  ok(compact(await page.locator(".tf-alert").first().innerText()).includes("Не пройден"), "failed attempt notice is shown");
  await page.waitForFunction(id => document.querySelector(`[data-testid="boss-row-${id}"]`)?.getAttribute("data-status") === "in_progress", nodeId);
  ok(compact(await bossRow.innerText()).includes("Попыток: 1 · осталось 2"), "failed attempt consumed one of three attempts");
  let afterFail = await api("GET", `/api/v1/learning/students/${sid}/rewards`, undefined, tcookie);
  eq(afterFail.body.balance.coins, 50, "failed boss attempt awards no coins");
  eq(afterFail.body.balance.xp, 40, "failed boss attempt awards no XP");
  eq(afterFail.body.transactions.length, 4, "failed boss attempt adds no ledger rows");
  await shot(page, "06-teacher-boss-failed-1440");
  pass("UI: преподаватель внёс попытку 1 «Не пройдена»; босс в процессе, осталось 2 попытки, наград нет");
  await bossRow.getByRole("button", { name: "Пройдена с бонусом", exact: true }).click();
  await page.locator(".tf-alert").filter({ hasText: /Попытка №2/ }).waitFor();
  const winNotice = compact(await page.locator(".tf-alert").first().innerText());
  ok(winNotice.includes("Пройден с бонусом") && winNotice.includes("Достижения"), "victory notice reports the bonus result and achievements");
  await page.waitForFunction(id => document.querySelector(`[data-testid="boss-row-${id}"]`)?.getAttribute("data-status") === "completed", nodeId);
  bossRowText = compact(await bossRow.innerText());
  ok(bossRowText.includes("Попыток: 2 · осталось 1"), "victory consumed the second attempt and shows one remaining");
  ok(await bossRow.getByRole("button", { name: "Пройдена с бонусом", exact: true }).isDisabled(), "completed boss cannot be recorded again");
  ok(await bossRow.getByRole("button", { name: "Не пройдена", exact: true }).isDisabled(), "completed boss cannot be marked failed");
  await shot(page, "07-teacher-boss-completed-1440");
  rewards = await api("GET", `/api/v1/learning/students/${sid}/rewards`, undefined, tcookie);
  eq(rewards.body.balance.coins, 160, "coins: homework 50 + boss base 15 + bonus 5 + achievements 40 + 50");
  eq(rewards.body.balance.xp, 122, "xp: homework 40 + boss base 8 + bonus 4 + achievements 30 + 40");
  eq(rewards.body.transactions.length, 12, "homework 2 + first_homework 2 + boss 4 + boss achievements 4 = 12 rows; failed attempt added none");
  eq(rewards.body.transactions.filter(t => t.source === "boss").length, 4, "boss base and bonus each got coins + xp exactly once");
  eq(rewards.body.transactions.filter(t => t.source === "achievement").length, 6, "three achievement rewards, two rows each");
  eq(rewards.body.achievements.filter(a => a.unlockedAt).map(a => a.code).sort(), ["boss_without_hints", "first_boss", "first_homework"], "exactly three achievements are unlocked");
  const bossApi = await api("GET", `/api/v1/boss/students/${sid}/nodes/${nodeId}`, undefined, tcookie);
  eq(bossApi.status, 200, "teacher reads boss state");
  eq(bossApi.body.attempts.map(a => a.result), ["passed_with_bonus", "failed"], "boss attempt history is stored newest first");
  eq(bossApi.body.boss.status, "completed", "boss state is completed");
  pass("UI: преподаватель внёс победу с бонусом; босс завершён, итог 160 монет и 122 XP, достижения first_boss и boss_without_hints");

  // ── 9. Ученик: магазин — покупка совы (авто-экипировка), покупка лиса (слот занят), экипировка лиса ──
  await sp.goto(BASE + "/app/student/shop");
  await sp.getByRole("heading", { name: "Магазин и боссы", exact: true }).waitFor();
  await sp.locator('[data-testid="shop-coins"]').waitFor();
  eq(await sp.locator('a[href="/app/student/shop"]').first().getAttribute("aria-current"), "page", "student shop nav is active");
  eq((await sp.locator('[data-testid="shop-coins"]').innerText()).trim(), "160", "student sees 160 earned coins before purchases");
  ok(!(await sp.getByRole("button", { name: "Пройдена с бонусом", exact: true }).count()), "student has no boss result authority buttons");
  const myBoss = sp.locator(`[data-testid="my-boss-${nodeId}"]`);
  await myBoss.waitFor();
  const myBossText = compact(await myBoss.innerText());
  ok(myBossText.includes("Пройден") && myBossText.includes("Попыток: 2 · осталось 1") && myBossText.includes("Не пройден") && myBossText.includes("Пройден с бонусом"), "student sees boss completion, remaining limit and both attempt outcomes");
  const owlShop = sp.locator('[data-testid="shop-item-item_avatar_owl"]');
  ok(compact(await owlShop.innerText()).includes("80 монет"), "owl avatar is offered for 80 coins");
  await owlShop.getByRole("button", { name: "Купить «Сова-стратег»", exact: true }).click();
  await sp.locator(".tf-alert").filter({ hasText: "Покупка подтверждена" }).waitFor();
  const owlNotice = compact(await sp.locator(".tf-alert").first().innerText());
  ok(owlNotice.includes("уже надет") && owlNotice.includes("Списано 80 монет"), "first avatar purchase is auto-equipped and debits 80 coins");
  await sp.waitForFunction(() => document.querySelector('[data-testid="shop-coins"]')?.textContent?.trim() === "80");
  eq((await sp.locator('[data-testid="shop-coins"]').innerText()).trim(), "80", "balance after owl purchase is 80 coins");
  ok(compact(await sp.locator('[data-testid="inventory-item_avatar_owl"]').innerText()).includes("Надето"), "bought owl is shown as equipped in the inventory");
  ok(compact(await sp.locator('[data-testid="hero-card"]').innerText()).includes("Сова-стратег"), "hero card shows the equipped owl");
  await shot(sp, "08-student-shop-owl-390");
  pass("UI: ученик купил сову за 80 монет — первая покупка авто-экипирована, баланс 80");
  const foxShop = sp.locator('[data-testid="shop-item-item_avatar_fox"]');
  ok(compact(await foxShop.innerText()).includes("60 монет"), "fox avatar is offered for 60 coins");
  await foxShop.getByRole("button", { name: "Купить «Лис-исследователь»", exact: true }).click();
  await sp.locator(".tf-alert").filter({ hasText: "Слот занят" }).waitFor();
  const foxNotice = compact(await sp.locator(".tf-alert").first().innerText());
  ok(foxNotice.includes("Покупка подтверждена") && foxNotice.includes("Списано 60 монет"), "second avatar purchase debits 60 coins and reports the occupied slot");
  await sp.waitForFunction(() => document.querySelector('[data-testid="shop-coins"]')?.textContent?.trim() === "20");
  eq((await sp.locator('[data-testid="shop-coins"]').innerText()).trim(), "20", "balance after fox purchase is 20 coins");
  const foxInv = compact(await sp.locator('[data-testid="inventory-item_avatar_fox"]').innerText());
  ok(foxInv.includes("Лис-исследователь") && !foxInv.includes("Надето") && foxInv.includes("Экипировать"), "fox is in the inventory but not equipped while the owl occupies the slot");
  ok(compact(await sp.locator('[data-testid="inventory-item_avatar_owl"]').innerText()).includes("Надето"), "owl remains equipped after the second purchase");
  await shot(sp, "09-student-shop-fox-bought-390");
  pass("UI: ученик купил лиса за 60 монет — слот занят, лис в инвентаре, баланс 20");
  await sp.getByRole("button", { name: "Экипировать «Лис-исследователь»", exact: true }).click();
  await sp.locator(".tf-alert").filter({ hasText: "экипирован" }).waitFor();
  await sp.waitForFunction(() => { const el = document.querySelector('[data-testid="inventory-item_avatar_fox"]'); return !!el && /Надето/.test(el.textContent || ""); });
  const equipNotice = compact(await sp.locator(".tf-alert").first().innerText());
  ok(equipNotice.includes("Лис-исследователь") && equipNotice.includes("экипирован"), "equip notice names the fox");
  ok(compact(await sp.locator('[data-testid="inventory-item_avatar_fox"]').innerText()).includes("Надето"), "fox is now shown as equipped");
  ok(!compact(await sp.locator('[data-testid="inventory-item_avatar_owl"]').innerText()).includes("Надето"), "owl is automatically removed from the avatar slot");
  ok(compact(await sp.locator('[data-testid="hero-card"]').innerText()).includes("Лис-исследователь"), "hero card switched to the fox");
  await shot(sp, "10-student-shop-fox-equipped-390");
  pass("UI: ученик экипировал лиса; сова снята с того же слота, герой обновился");

  // ── 10. Reload обеих ролей: состояние сохраняется ──
  await sp.setViewportSize({ width: 390, height: 844 });
  await sp.reload();
  await sp.getByRole("heading", { name: "Магазин и боссы", exact: true }).waitFor();
  await sp.locator('[data-testid="hero-card"]').waitFor();
  await sp.waitForFunction(() => document.querySelector('[data-testid="shop-coins"]')?.textContent?.trim() === "20");
  eq((await sp.locator('[data-testid="shop-coins"]').innerText()).trim(), "20", "balance survives reload");
  ok(compact(await sp.locator('[data-testid="hero-card"]').innerText()).includes("Лис-исследователь"), "hero uses the fox after reload");
  ok(compact(await sp.locator('[data-testid="inventory-item_avatar_fox"]').innerText()).includes("Надето"), "fox stays equipped after reload");
  ok(!compact(await sp.locator('[data-testid="inventory-item_avatar_owl"]').innerText()).includes("Надето"), "owl stays unequipped after reload");
  eq(await sp.locator('[data-testid^="inventory-item_"]').count(), 2, "inventory keeps exactly two items after reload");
  ok(compact(await myBoss.innerText()).includes("Пройден с бонусом") && compact(await myBoss.innerText()).includes("Попыток: 2 · осталось 1"), "boss attempt history survives reload");
  await shot(sp, "11-student-shop-reload-390");
  pass("UI: reload ученика сохранил баланс 20 монет, героя-лиса, обе вещи инвентаря и историю попыток босса");
  await page.reload();
  await page.locator("#boss-student").waitFor();
  await page.locator("#boss-student").selectOption(sid);
  await page.waitForFunction(id => document.querySelector(`[data-testid="boss-row-${id}"]`)?.getAttribute("data-status") === "completed", nodeId);
  const reloadedBossText = compact(await bossRow.innerText());
  ok(reloadedBossText.includes("Попыток: 2 · осталось 1"), "teacher shop reload keeps the completed boss with two used attempts");
  ok((await bossRow.getByRole("button", { name: "Пройдена с бонусом", exact: true }).isDisabled()) && (await bossRow.getByRole("button", { name: "Не пройдена", exact: true }).isDisabled()), "completed boss result buttons stay disabled after reload");
  eq(await page.locator('a[href="/app/teacher/shop"]').first().getAttribute("aria-current"), "page", "teacher stays on the active shop section after reload");
  await shot(page, "12-teacher-shop-reload-1440");
  await page.getByRole("link", { name: /Домашние задания/ }).first().click();
  await page.waitForURL(/\/app\/teacher\/homework/);
  await page.getByRole("heading", { name: "Домашние задания", exact: true }).waitFor();
  await page.locator(".tf-hw-list-item").filter({ hasText: title }).click();
  await page.locator(".tf-hw-revision").filter({ hasText: "Ревизия 2" }).waitFor();
  await page.locator(".tf-hw-revision").filter({ hasText: "Ревизия 1" }).waitFor();
  ok(compact(await page.locator(".tf-hw-detail-head").innerText()).includes("Проверено"), "teacher homework reload keeps the reviewed status");
  eq(await page.locator(".tf-hw-revision").count(), 2, "teacher homework reload keeps both revisions");
  const tReloadReview = compact(await page.locator(".tf-hw-revision").first().innerText());
  ok(tReloadReview.includes(reviewComment) && tReloadReview.includes("40 монет") && tReloadReview.includes("30 XP"), "teacher reload keeps the review comment and high-tier reward");
  eq(await page.locator(".tf-hw-download").allTextContents(), ["доработка.txt", "решение.png", "пояснение.txt"], "teacher reload keeps all three attachments");
  await shot(page, "13-teacher-homework-reload-1440");
  pass("UI: reload преподавателя сохранил проверенное ДЗ, обе ревизии, комментарий, награду, вложения и результат босса");
  await sp.setViewportSize({ width: 390, height: 844 });
  await sp.goto(BASE + "/app/student/homework");
  await sp.getByRole("heading", { name: "Домашние задания", exact: true }).waitFor();
  await sp.locator(".tf-hw-list-item").filter({ hasText: title }).click();
  await sp.locator(".tf-hw-revision").filter({ hasText: "Ревизия 2" }).waitFor();
  await sp.locator(".tf-hw-revision").filter({ hasText: "Ревизия 1" }).waitFor();
  ok(compact(await sp.locator(".tf-hw-detail-head").innerText()).includes("Проверено"), "student reload keeps the reviewed status");
  eq(await sp.locator(".tf-hw-revision").count(), 2, "student reload keeps both revisions");
  const sReloadReview = compact(await sp.locator(".tf-hw-revision").first().innerText());
  ok(sReloadReview.includes(reviewComment) && sReloadReview.includes("40 монет") && sReloadReview.includes("30 XP"), "student reload keeps the review comment and reward 40 coins / 30 XP");
  eq(await sp.locator(".tf-hw-download").allTextContents(), ["доработка.txt", "решение.png", "пояснение.txt"], "student reload keeps all three attachments");
  await shot(sp, "14-student-homework-reviewed-390");

  // ── 11. HTTP-согласованность: баланс, ledger, ДЗ, вложения, магазин, финансы ──
  const sLogin = await api("POST", "/api/v1/auth/login", { email: studentEmail, password: studentPass });
  eq(sLogin.status, 200, "main student logs in via API for authorization checks"); const scookie = sLogin.cookie; ok(!!scookie, "student session cookie received");
  const finalRewards = await api("GET", `/api/v1/learning/students/${sid}/rewards`, undefined, tcookie);
  eq(finalRewards.status, 200, "teacher reads final rewards after purchases");
  const rr = finalRewards.body;
  eq(rr.balance.coins, 20, "final coins balance is 20");
  eq(rr.balance.xp, 122, "final XP balance is 122");
  eq(rr.transactions.length, 14, "final ledger has 14 rows: homework 2, boss 4, achievements 6, purchases 2");
  const ledger = rr.transactions;
  const coinRows = ledger.filter(t => t.rewardKind === "coins"), xpRows = ledger.filter(t => t.rewardKind === "xp");
  eq(coinRows.reduce((s, t) => s + t.amount, 0), rr.balance.coins, "sum of coin ledger rows equals balance.coins");
  eq(xpRows.reduce((s, t) => s + t.amount, 0), rr.balance.xp, "sum of xp ledger rows equals balance.xp");
  const bySource = {}, coinsBySource = {}, xpBySource = {};
  for (const t of ledger) bySource[t.source] = (bySource[t.source] ?? 0) + 1;
  for (const t of coinRows) coinsBySource[t.source] = (coinsBySource[t.source] ?? 0) + t.amount;
  for (const t of xpRows) xpBySource[t.source] = (xpBySource[t.source] ?? 0) + t.amount;
  eq(bySource, { homework: 2, achievement: 6, boss: 4, manual_adjustment: 2 }, "ledger rows grouped by source");
  eq(coinsBySource, { homework: 40, achievement: 100, boss: 20, manual_adjustment: -140 }, "coin ledger by source: +40 homework, +100 achievements, +20 boss, -140 purchases");
  eq(xpBySource, { homework: 30, achievement: 80, boss: 12 }, "xp ledger by source: +30 homework, +80 achievements, +12 boss");
  eq(ledger.filter(t => t.source === "manual_adjustment").map(t => t.amount).sort((a, b) => a - b), [-80, -60], "purchase debits are -80 (owl) and -60 (fox)");
  ok(ledger.filter(t => t.source === "manual_adjustment").every(t => t.rewardKind === "coins" && /^Покупка: /.test(t.reason)), "debits are coin purchase rows with purchase reasons");
  ok(ledger.every(t => t.reversalOfId === null), "no reversal rows in the ledger");
  eq(new Set(ledger.map(t => t.idempotencyKey)).size, 14, "all 14 ledger rows have unique idempotency keys");
  ok(ledger.every(t => !!t.createdAt && !!t.id), "every ledger row has id and timestamp");
  eq(ledger.filter(t => t.source === "homework").map(t => t.amount).sort((a, b) => a - b), [30, 40], "homework base reward rows are exactly xp 30 and coins 40");
  eq(ledger.filter(t => t.source === "boss").map(t => t.amount).sort((a, b) => a - b), [4, 5, 8, 15], "boss rows are base 15/8 and bonus 5/4");

  const mine = await api("GET", "/api/v1/me/rewards", undefined, scookie);
  eq(mine.status, 200, "student reads own rewards");
  eq(mine.body.balance, rr.balance, "student sees the same balance as the teacher");
  eq(mine.body.transactions.map(t => [t.id, t.source, t.rewardKind, t.amount, t.idempotencyKey]), ledger.map(t => [t.id, t.source, t.rewardKind, t.amount, t.idempotencyKey]), "student and teacher see the identical ledger");
  eq(mine.body.achievements.filter(a => a.unlockedAt).map(a => a.code).sort(), ["boss_without_hints", "first_boss", "first_homework"], "student sees exactly three unlocked achievements");
  eq(rr.achievements.filter(a => a.unlockedAt).map(a => a.code).sort(), ["boss_without_hints", "first_boss", "first_homework"], "teacher sees the same three unlocked achievements");

  const shop = await api("GET", "/api/v1/me/shop", undefined, scookie);
  eq(shop.status, 200, "student reads own shop state");
  eq(shop.body.balance.coins, 20, "shop balance matches the ledger coins");
  eq(shop.body.balance.xp, 122, "shop balance XP matches the ledger XP");
  eq(shop.body.inventory.length, 2, "inventory holds exactly two purchased avatars");
  const invByKey = Object.fromEntries(shop.body.inventory.map(e => [e.item.key, e]));
  ok(!!invByKey.item_avatar_fox && !!invByKey.item_avatar_owl, "inventory contains fox and owl");
  eq(invByKey.item_avatar_fox.item.title, "Лис-исследователь", "fox title in inventory");
  eq(invByKey.item_avatar_owl.item.title, "Сова-стратег", "owl title in inventory");
  eq(invByKey.item_avatar_fox.pricePaidCoins, 60, "fox was paid 60 coins");
  eq(invByKey.item_avatar_owl.pricePaidCoins, 80, "owl was paid 80 coins");
  eq(invByKey.item_avatar_fox.equipped, true, "fox is equipped");
  eq(invByKey.item_avatar_owl.equipped, false, "owl is not equipped");
  eq(shop.body.equipped.map(e => e.item.key), ["item_avatar_fox"], "exactly one item is equipped: fox");
  ok(shop.body.inventory.every(e => !!e.purchasedAt), "purchase timestamps persist for both items");
  eq(shop.body.items.find(x => x.key === "item_avatar_fox").priceCoins, 60, "catalog price of fox remains 60");
  eq(shop.body.items.find(x => x.key === "item_avatar_owl").priceCoins, 80, "catalog price of owl remains 80");
  await sp.goto(BASE + "/app/student/shop");
  await sp.getByRole("heading", { name: "Магазин и боссы", exact: true }).waitFor();
  await sp.reload();
  await sp.locator('[data-testid="shop-coins"]').waitFor();
  eq((await sp.locator('[data-testid="shop-coins"]').innerText()).trim(), "20", "UI shows the ledger-consistent balance 20 after the second reload");

  const hwRes = await api("GET", `/api/v1/homework/assignments/${aid}`, undefined, tcookie);
  eq(hwRes.status, 200, "teacher reads final homework detail");
  const hw = hwRes.body, a = hw.assignment;
  eq(a.status, "reviewed", "homework status is reviewed");
  eq(a.revision, 2, "homework has revision 2");
  eq(a.rewardRevision, 2, "reward is tied to revision 2");
  eq(a.rewardTier, "high", "reward tier is high");
  eq(a.coinsAwarded, 40, "assignment records 40 awarded coins");
  eq(a.xpAwarded, 30, "assignment records 30 awarded XP");
  eq(a.teacherComment, reviewComment, "assignment stores the review comment");
  ok(!!a.reviewedAt, "assignment review timestamp is set");
  eq(hw.submissions.map(s => s.revision), [2, 1], "submissions are returned newest first: revision 2 then 1");
  const rev2 = hw.submissions[0], rev1 = hw.submissions[1];
  eq(rev2.submissionText, "Другой способ: 2 + 2 = 4 по числовой прямой.", "revision 2 keeps the resubmitted text");
  eq(rev2.attachments.map(x => x.name), ["доработка.txt"], "revision 2 has the single revision file");
  ok(!!rev2.reviewedAt && rev2.rewardTier === "high" && rev2.coinsAwarded === 40 && rev2.xpAwarded === 30 && rev2.teacherComment === reviewComment, "revision 2 is the reviewed one with high reward and comment");
  eq(rev1.submissionText, "Решение во вложении, ответ 4.", "revision 1 keeps the original answer text");
  eq(rev1.reviewedAt, null, "revision 1 was returned, not rewarded");
  eq(rev1.teacherComment, returnComment, "revision 1 keeps the return comment");
  eq(rev1.attachments.map(x => x.name), ["решение.png", "пояснение.txt"], "revision 1 keeps both original attachments");
  eq(rev1.attachments.map(x => x.mimeType), ["image/png", "text/plain"], "revision 1 attachment MIME types are preserved");
  eq(rev1.attachments[0].sizeBytes, png.length, "stored PNG size matches the synthetic original");
  eq(rev1.attachments[1].sizeBytes, txt.length, "stored TXT size matches the synthetic original");
  eq(rev2.attachments[0].sizeBytes, txt2.length, "stored revision TXT size matches the synthetic original");
  eq(rev1.attachments.map(x => x.sha256), [sha256(png), sha256(txt)], "stored sha256 of revision 1 files matches the originals");
  eq(rev2.attachments[0].sha256, sha256(txt2), "stored sha256 of revision 2 file matches the original");
  ok(hw.submissions.every(s => s.attachments.every(at => at.downloadUrl.startsWith("/api/v1/homework/attachments/"))), "teacher attachment links are teacher-scoped");
  const hwStudent = await api("GET", `/api/v1/me/homework/${aid}`, undefined, scookie);
  eq(hwStudent.status, 200, "student reads own homework detail");
  eq(hwStudent.body.assignment.status, "reviewed", "student sees reviewed status via API");
  eq(hwStudent.body.assignment.revision, 2, "student sees revision 2 via API");
  eq(hwStudent.body.assignment.coinsAwarded, 40, "student sees 40 awarded coins");
  eq(hwStudent.body.assignment.xpAwarded, 30, "student sees 30 awarded XP");
  eq(hwStudent.body.assignment.teacherComment, reviewComment, "student sees the review comment via API");
  eq(hwStudent.body.submissions.map(s => s.revision), [2, 1], "student sees both revisions");
  eq(hwStudent.body.submissions[0].attachments.map(x => x.name), ["доработка.txt"], "student sees revision 2 attachment");
  eq(hwStudent.body.submissions[1].attachments.map(x => x.name), ["решение.png", "пояснение.txt"], "student sees revision 1 attachments");
  ok(hwStudent.body.submissions.every(s => s.attachments.every(at => at.downloadUrl.startsWith("/api/v1/me/homework/attachments/"))), "student attachment links are me-scoped");
  const sList = await api("GET", "/api/v1/me/homework", undefined, scookie);
  eq(sList.status, 200, "student lists own homework");
  const sItem = sList.body.assignments.find(x => x.id === aid);
  ok(!!sItem && sItem.status === "reviewed" && sItem.revision === 2, "student homework list shows the reviewed revision 2");
  const originals = { "решение.png": { buf: png, mime: "image/png" }, "пояснение.txt": { buf: txt, mime: "text/plain" }, "доработка.txt": { buf: txt2, mime: "text/plain" } };
  for (const [role, cookie, subs] of [["teacher", tcookie, hw.submissions], ["student", scookie, hwStudent.body.submissions]]) {
    let count = 0;
    for (const s of subs) for (const at of s.attachments) {
      const exp = originals[at.name];
      ok(!!exp, `${role}: attachment ${at.name} is one of the synthetic originals`);
      const r = await raw(at.downloadUrl, cookie);
      eq(r.status, 200, `${role} downloads ${at.name} (rev ${s.revision})`);
      eq(sha256(r.buffer), sha256(exp.buf), `${role}: downloaded bytes of ${at.name} match the synthetic original`);
      eq(at.sha256, sha256(exp.buf), `${role}: stored digest of ${at.name} matches the original`);
      eq(r.headers.get("x-file-sha256"), at.sha256, `${role}: x-file-sha256 header of ${at.name} matches the stored digest`);
      eq(r.buffer.length, exp.buf.length, `${role}: downloaded length of ${at.name} matches`);
      ok((r.headers.get("content-type") ?? "").includes(exp.mime), `${role}: content-type of ${at.name} is ${exp.mime}`);
      ok((r.headers.get("content-disposition") ?? "").includes("attachment"), `${role}: ${at.name} is served as an attachment`);
      count++;
    }
    eq(count, 3, `${role} downloads exactly three attachments`);
  }
  const fin = await api("GET", `/api/v1/finance/students/${sid}`, undefined, tcookie);
  eq(fin.status, 200, "teacher reads student finance");
  eq(fin.body.finance.currency, "RUB", "finance currency is RUB");
  eq(fin.body.finance.totals.chargedKopecks, 0, "no lesson charges exist in this fresh synthetic DB");
  eq(fin.body.finance.totals.paidKopecks, 0, "no ruble payments exist");
  eq(fin.body.finance.totals.outstandingKopecks, 0, "no ruble debt exists");
  eq(fin.body.finance.charges.length, 0, "finance has no charges");
  eq(fin.body.finance.payments.length, 0, "finance has no payments");
  ok(rr.balance.coins === 20 && fin.body.finance.totals.paidKopecks === 0, "game coins are not mixed with real-money finance");
  pass("HTTP: баланс 20 монет / 122 XP, ledger из 14 строк, инвентарь, ДЗ с двумя ревизиями и все три вложения согласованы; финансы в RUB пусты");

  // ── 12. HTTP-безопасность: аноним, ученик против teacher API, чужие данные ──
  const before = {
    rewards: JSON.parse(JSON.stringify(rr)),
    shop: JSON.parse(JSON.stringify(shop.body)),
    homework: JSON.parse(JSON.stringify(hwRes.body)),
    foreign: JSON.parse(JSON.stringify((await api("GET", `/api/v1/homework/assignments/${otherAid}`, undefined, tcookie)).body)),
  };
  const security = { anonymous401: 0, studentForbidden403: 0, teacherForbiddenOnStudentApi403: 0, foreignNotFound404: 0 };
  async function deny(kind, method, path, cookie, body, label, expected) {
    const r = await api(method, path, body, cookie);
    eq(r.status, expected, label);
    eq(r.body?.error?.code, ERROR_CODES[expected], label + " (error code)");
    ok(typeof r.body?.error?.message === "string" && r.body.error.message.length > 0, label + " (error message present)");
    security[kind]++;
    return r;
  }
  const pngId = rev1.attachments[0].id, txtId = rev1.attachments[1].id;
  // 12.1 Аноним без cookie → 401
  await deny("anonymous401", "GET", "/api/v1/overview", undefined, undefined, "anon cannot read teacher overview", 401);
  await deny("anonymous401", "GET", "/api/v1/students", undefined, undefined, "anon cannot list students", 401);
  await deny("anonymous401", "GET", `/api/v1/finance/students/${sid}`, undefined, undefined, "anon cannot read student finance", 401);
  await deny("anonymous401", "GET", `/api/v1/homework/assignments/${aid}`, undefined, undefined, "anon cannot read the assignment", 401);
  await deny("anonymous401", "GET", `/api/v1/homework/attachments/${pngId}/download`, undefined, undefined, "anon cannot download the homework file", 401);
  await deny("anonymous401", "GET", `/api/v1/learning/students/${sid}/rewards`, undefined, undefined, "anon cannot read rewards", 401);
  await deny("anonymous401", "GET", "/api/v1/me/shop", undefined, undefined, "anon cannot read the shop", 401);
  await deny("anonymous401", "GET", `/api/v1/me/homework/${aid}`, undefined, undefined, "anon cannot read student homework", 401);
  const anonSubmit = await deny("anonymous401", "POST", `/api/v1/me/homework/${aid}/submit`, undefined, { submissionText: "hack", expectedRevision: 2 }, "anon cannot submit homework", 401);
  ok(!anonSubmit.text.includes(title), "anonymous 401 body does not echo assignment data");
  pass("HTTP: аноним получает 401 на teacher API, финансы, ДЗ, вложения, награды, магазин и отправку работы");

  // 12.2 Ученик против teacher API/финансов/мутаций → 403
  ok(!!scookie, "student cookie is available for the 403 matrix");
  const forbidden = [
    ["GET", "/api/v1/overview", undefined, "student cannot read teacher overview/analytics"],
    ["GET", "/api/v1/students", undefined, "student cannot list teacher students"],
    ["POST", "/api/v1/students", { name: "Взлом", contacts: "@hack", defaultHourlyRate: 1000, invitationEmail: `hack.${suffix}@example.test` }, "student cannot create students"],
    ["GET", `/api/v1/finance/students/${sid}`, undefined, "student cannot read own finance"],
    ["GET", `/api/v1/finance/students/${otherSid}`, undefined, "student cannot read foreign finance"],
    ["GET", `/api/v1/courses/${cid}`, undefined, "student cannot read the teacher course view"],
    ["GET", `/api/v1/courses/${cid}/students`, undefined, "student cannot read the course roster"],
    ["POST", "/api/v1/courses", { title: "Взлом", description: "hack" }, "student cannot create courses"],
    ["GET", `/api/v1/homework/assignments?studentId=${sid}`, undefined, "student cannot list teacher homework"],
    ["GET", `/api/v1/homework/assignments/${aid}`, undefined, "student cannot read teacher assignment detail"],
    ["GET", `/api/v1/homework/attachments/${pngId}/download`, undefined, "student cannot use the teacher attachment endpoint"],
    ["POST", `/api/v1/homework/assignments/${aid}/return`, { comment: "hack", expectedRevision: 2 }, "student cannot return homework"],
    ["POST", `/api/v1/homework/assignments/${aid}/review`, { tier: "low", comment: "hack", expectedRevision: 2 }, "student cannot review/reward homework"],
    ["POST", "/api/v1/homework/assignments", { studentId: sid, title: "Взлом" }, "student cannot assign homework"],
    ["GET", `/api/v1/learning/students/${sid}/rewards`, undefined, "student cannot read the teacher rewards endpoint"],
    ["POST", `/api/v1/learning/students/${sid}/rewards/manual`, { kind: "coins", amount: 1000000, reason: "hack" }, "student cannot mint manual coins"],
    ["GET", `/api/v1/boss/students/${sid}/nodes/${nodeId}`, undefined, "student cannot read the teacher boss endpoint"],
    ["POST", `/api/v1/boss/students/${sid}/nodes/${nodeId}/attempts`, { result: "passed_with_bonus" }, "student cannot record a boss victory"],
    ["GET", "/api/v1/shop/items", undefined, "student cannot list the admin shop catalog"],
    ["PATCH", "/api/v1/shop/items/item_avatar_owl", { expectedRevision: 1, priceCoins: 0 }, "student cannot change shop prices"],
  ];
  for (const [method, path, body, label] of forbidden) await deny("studentForbidden403", method, path, scookie, body, label, 403);
  pass("HTTP: ученик получает 403 на teacher API, чужие и свои финансы, ревизии/проверку ДЗ, ручное начисление монет, результат босса и изменение каталога");

  // 12.3 Учитель не может действовать как ученик → 403
  await deny("teacherForbiddenOnStudentApi403", "GET", "/api/v1/me/shop", tcookie, undefined, "teacher cannot use the student shop API", 403);
  await deny("teacherForbiddenOnStudentApi403", "GET", "/api/v1/me/rewards", tcookie, undefined, "teacher cannot use the student rewards API", 403);
  await deny("teacherForbiddenOnStudentApi403", "GET", `/api/v1/me/homework/${aid}`, tcookie, undefined, "teacher cannot use the student homework endpoint", 403);

  // 12.4 Чужие данные → 404 (основной ученик не читает/не меняет работу второго ученика, и наоборот)
  const f1 = await deny("foreignNotFound404", "GET", `/api/v1/me/homework/${otherAid}`, scookie, undefined, "main student cannot read foreign assignment", 404);
  const f2 = await deny("foreignNotFound404", "POST", `/api/v1/me/homework/${otherAid}/submit`, scookie, { submissionText: "hack", expectedRevision: 0 }, "main student cannot submit to foreign assignment", 404);
  const f3 = await deny("foreignNotFound404", "GET", `/api/v1/me/homework/attachments/${otherAttId}/download`, scookie, undefined, "main student cannot download foreign attachment", 404);
  const f4 = await deny("foreignNotFound404", "GET", `/api/v1/me/homework/${aid}`, otherCookie, undefined, "foreign student cannot read the main assignment", 404);
  const f5 = await deny("foreignNotFound404", "GET", `/api/v1/me/homework/attachments/${pngId}/download`, otherCookie, undefined, "foreign student cannot download the main attachment", 404);
  const f6 = await deny("foreignNotFound404", "POST", `/api/v1/me/homework/${aid}/submit`, otherCookie, { submissionText: "hack", expectedRevision: 2 }, "foreign student cannot submit to the main assignment", 404);
  for (const [label, r] of [["foreign assignment", f1], ["foreign submit", f2], ["foreign attachment", f3]]) ok(!r.text.includes("Чужой ответ") && !r.text.includes("чужое.txt") && !r.text.includes(otherAid), `${label} 404 body does not leak foreign data`);
  for (const [label, r] of [["main assignment", f4], ["main attachment", f5], ["main submit", f6]]) ok(!r.text.includes(title) && !r.text.includes(aid) && !r.text.includes(pngId), `${label} 404 body does not leak main student's data`);
  pass("HTTP: чужое ДЗ и вложение недоступны ученику (404 без утечки данных); чужой ученик не читает и не меняет основное ДЗ");

  // ── 13. После всех запрещённых попыток состояние не изменилось ──
  const afterRewards = await api("GET", `/api/v1/learning/students/${sid}/rewards`, undefined, tcookie);
  eq(afterRewards.status, 200, "rewards still readable after denied attempts");
  eq(afterRewards.body, before.rewards, "balance, ledger and achievements are unchanged after all denied attempts");
  const afterShop = await api("GET", "/api/v1/me/shop", undefined, scookie);
  eq(afterShop.status, 200, "shop still readable after denied attempts");
  eq(afterShop.body, before.shop, "inventory, equipment and prices are unchanged after all denied attempts");
  const afterHw = await api("GET", `/api/v1/homework/assignments/${aid}`, undefined, tcookie);
  eq(afterHw.status, 200, "homework still readable after denied attempts");
  eq(afterHw.body, before.homework, "homework status, comment, reward and files are unchanged after all denied attempts");
  const afterMainForStudent = await api("GET", `/api/v1/me/homework/${aid}`, undefined, scookie);
  eq(afterMainForStudent.status, 200, "main student still reads own homework after denied attempts");
  eq(afterMainForStudent.body.assignment.revision, 2, "main homework still at revision 2");
  eq(afterMainForStudent.body.submissions.length, 2, "main homework still has two revisions");
  const afterForeign = await api("GET", `/api/v1/homework/assignments/${otherAid}`, undefined, tcookie);
  eq(afterForeign.status, 200, "teacher still reads the foreign assignment");
  eq(afterForeign.body, before.foreign, "foreign assignment is unchanged after main student's denied attempts");
  eq(afterForeign.body.assignment.revision, 1, "foreign assignment still has its single original revision");
  eq(afterForeign.body.submissions.length, 1, "foreign assignment still has one submission");
  const afterForeignShop = await api("GET", "/api/v1/me/shop", undefined, otherCookie);
  eq(afterForeignShop.status, 200, "foreign student shop remains readable");
  eq(afterForeignShop.body.inventory.length, 0, "foreign student inventory is untouched");
  eq(afterForeignShop.body.balance.coins, 0, "foreign student balance is untouched");
  pass("HTTP: после всех 401/403/404 состояние не изменилось — баланс, ledger, инвентарь, ДЗ и чужие данные те же");

  eq(errors, [], "teacher browser has no page/console errors");
  eq(serrors, [], "student browser has no page/console errors");

  const report = {
    ok: true, stage: 53,
    scenario: "unified teacher+student UI journey on one fresh synthetic PostgreSQL database",
    startedAt, durationMs: Date.now() - new Date(startedAt).getTime(),
    baseUrl: BASE, passes, checks, secretsLogged: false,
    database: { engine: "PostgreSQL", name: process.env.T16_DB_NAME ?? "tutor_flow_t16_unified_ui", freshSynthetic: true },
    milestones,
    balances: { coins: rr.balance.coins, xp: rr.balance.xp, level: rr.balance.level },
    ledger: { rows: ledger.length, bySource, coinsBySource, xpBySource, purchaseDebits: [-80, -60], reversals: 0 },
    homework: { assignmentId: aid, status: a.status, revision: a.revision, rewardRevision: a.rewardRevision, rewardTier: a.rewardTier, coinsAwarded: a.coinsAwarded, xpAwarded: a.xpAwarded, revisions: hw.submissions.map(s => s.revision), attachments: hw.submissions.flatMap(s => s.attachments.map(x => ({ revision: s.revision, name: x.name, mimeType: x.mimeType, sizeBytes: x.sizeBytes, sha256: x.sha256 }))), downloadsVerified: 6 },
    boss: { nodeId, title: bossTitle, status: bossApi.body.boss.status, attemptsNewestFirst: bossApi.body.attempts.map(x => x.result), coins: 110, xp: 82 },
    shop: { balanceCoins: shop.body.balance.coins, inventory: shop.body.inventory.map(e => ({ key: e.item.key, title: e.item.title, pricePaidCoins: e.pricePaidCoins, equipped: e.equipped })), equipped: shop.body.equipped.map(e => e.item.key) },
    achievementsUnlocked: rr.achievements.filter(x => x.unlockedAt).map(x => x.code).sort(),
    finance: { currency: fin.body.finance.currency, chargedKopecks: fin.body.finance.totals.chargedKopecks, paidKopecks: fin.body.finance.totals.paidKopecks, outstandingKopecks: fin.body.finance.totals.outstandingKopecks },
    security,
    integrity: { rewardsUnchangedAfterDeniedAttempts: true, shopUnchangedAfterDeniedAttempts: true, homeworkUnchangedAfterDeniedAttempts: true, foreignDataUnchanged: true },
    clientErrors: { teacher: errors.length, student: serrors.length },
    screenshots,
  };
  await writeFile(REPORT + "/browser-report.json", JSON.stringify(report, null, 2) + "\n");
  console.log(`STAGE53 UNIFIED UI JOURNEY PASSED passes=${passes} checks=${checks} secretsLogged=false`);
  process.exitCode = 0;
} catch (e) {
  console.error("STAGE53 UNIFIED UI JOURNEY FAILED", e?.message);
  const extra = [];
  if (page) await page.screenshot({ path: REPORT + "/shots/failure-debug-teacher.png", fullPage: true }).then(() => extra.push("failure-debug-teacher.png")).catch(() => {});
  if (sp) await sp.screenshot({ path: REPORT + "/shots/failure-debug-student.png", fullPage: true }).then(() => extra.push("failure-debug-student.png")).catch(() => {});
  await writeFile(REPORT + "/browser-report.json", JSON.stringify({ ok: false, stage: 53, startedAt, passes, checks, secretsLogged: false, error: String(e?.message ?? e), milestones, screenshots: [...screenshots, ...extra] }, null, 2) + "\n").catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
}
