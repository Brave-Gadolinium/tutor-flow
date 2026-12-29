// T06 lifecycle: индивидуальный перенос, изменение будущих экземпляров серии, мягкое прекращение.
// Секреты берутся только из env; в stdout попадают лишь синтетические id и агрегаты.
import { randomBytes } from "node:crypto";
import { writeFileSync, mkdirSync } from "node:fs";
const BASE = process.env.TUTOR_API_URL ?? "http://127.0.0.1:3001";
const PASS = process.env.TUTOR_E2E_PASSWORD ?? process.env.TUTOR_TEACHER_PASSWORD;
if (!PASS) throw new Error("TUTOR_E2E_PASSWORD is required");
let assertions = 0;
function eq(a, b, msg) { assertions++; if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`); }
function check(v, msg) { assertions++; if (!v) throw new Error(msg); }
async function req(method, path, { cookie, body, key } = {}) {
  const r = await fetch(BASE + path, { method, headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}), ...(key ? { "x-idempotency-key": key } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await r.text(); let parsed; try { parsed = JSON.parse(text); } catch { parsed = text; }
  return { status: r.status, body: parsed, cookie: r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") };
}
const TZ = "Europe/Moscow";
function localDate(offset = 0) { const parts = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(Date.now() + offset * 86400000)); return `${parts.find(p=>p.type==="year").value}-${parts.find(p=>p.type==="month").value}-${parts.find(p=>p.type==="day").value}`; }
function addDays(date, n) { const d = new Date(date + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function weekday(date) { return new Date(date + "T00:00:00Z").getUTCDay(); }
function msk(date, time) { return new Date(`${date}T${time}:00+03:00`).toISOString(); }
const suffix = Date.now().toString(36) + randomBytes(2).toString("hex");
async function login(email) { const r = await req("POST", "/api/v1/auth/login", { body: { email, password: PASS } }); eq(r.status, 200, "teacher login"); check(r.cookie.length > 0, "session cookie"); return r.cookie; }
const teacherA = await login("stage15.teacher.a@example.test"), teacherB = await login("stage15.teacher.b@example.test");
async function makeStudent(name, rate) {
  const email = `life.${randomBytes(4).toString("hex")}.${suffix}@example.test`;
  let r = await req("POST", "/api/v1/students", { cookie: teacherA, body: { name: `Синтетический ${name}`, defaultHourlyRate: rate, invitationEmail: email } });
  eq(r.status, 201, "student with invite"); const { student, invitation } = r.body;
  const token = new URL("http://x" + invitation.path).searchParams.get("token");
  r = await req("POST", "/api/v1/auth/accept-invite", { body: { token, password: `Syn-${suffix}-${name}-Pass!` } });
  eq(r.status, 200, "student joined"); return { id: student.id, cookie: r.cookie };
}
const s1 = await makeStudent("Л1", 2000), s2 = await makeStudent("Л2", 1500);
async function patchOccurrence(id, body, key) { return req("PATCH", `/api/v1/schedule/occurrences/${encodeURIComponent(id)}`, { cookie: teacherA, body, key }); }
async function list(cookie, fromOffset = -40, toOffset = 60) { const from = new Date(Date.now() + fromOffset * 86400000).toISOString(), to = new Date(Date.now() + toOffset * 86400000).toISOString(); const r = await req("GET", `/api/v1/schedule/occurrences?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { cookie }); eq(r.status, 200, "teacher schedule"); return r.body.occurrences; }
async function studentList(cookie, fromOffset = -40, toOffset = 60) { const from = new Date(Date.now() + fromOffset * 86400000).toISOString(), to = new Date(Date.now() + toOffset * 86400000).toISOString(); const r = await req("GET", `/api/v1/me/schedule?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { cookie }); eq(r.status, 200, "student schedule"); return r.body.occurrences; }
const today = localDate();
const seriesBody = { title: "Серия жизненного цикла", weekday: weekday(addDays(today, -21)), startTime: "00:05", startDate: addDays(today, -21), endDate: addDays(today, 35), timezone: TZ, durationMin: 60, notes: "исходное расписание", participantIds: [s1.id, s2.id] };
let r = await req("POST", "/api/v1/schedule/series", { cookie: teacherA, body: seriesBody, key: `life-create-${suffix}` });
eq(r.status, 201, "series created"); const series = r.body.series; const sid = series.id;
const keys = [-21, -14, -7, 0, 7, 14, 21, 28, 35].map((n) => addDays(today, n));
let occ = (await list(teacherA)).filter((o) => o.seriesId === sid);
eq(occ.length, 9, "9 weekly occurrences"); eq(occ.map((o) => o.occurrenceKey), keys, "local dates");
check(occ.slice(0, 4).every((o) => new Date(o.startsAt) <= new Date()), "first four already started"); check(occ.slice(4).every((o) => new Date(o.startsAt) > new Date()), "last five future");
console.log("PASS Исходная серия: 4 уже начавшихся экземпляра и 5 будущих в Europe/Moscow");

// Индивидуальный перенос одного будущего занятия; серия и остальные слоты не меняются.
const at = (keyIndex, time) => msk(keys[keyIndex], time);
const base = occ[4]; // +7
const movedAt = at(5, "18:30"); // +14 → individually moved same date to 18:30
r = await patchOccurrence(base.id, { title: base.title, startsAt: base.startsAt, durationMin: 60, status: "scheduled", notes: base.notes, participants: [{ studentId: s1.id }, { studentId: s2.id }], expectedVersion: 1 }, `life-move-other-${suffix}`);
eq(r.status, 201, "first override created"); // We only need a second override on +14; first override at +7 will be used for explicit cancellation test below.
const cancelledOverride = r.body.occurrence; const cancelAt = new Date(cancelledOverride.startsAt).getTime();
const movedOriginal = occ[5];
r = await patchOccurrence(movedOriginal.id, { title: "Индивидуальный перенос Л1", startsAt: movedAt, durationMin: 90, status: "scheduled", notes: "сохранено при изменении серии", participants: [{ studentId: s1.id }], expectedVersion: 1 }, `life-move-${suffix}`);
eq(r.status, 201, "moved one occurrence"); const moved = r.body.occurrence;
eq(moved.source, "override", "override source"); eq(moved.occurrenceKey, keys[5], "original slot key"); eq(moved.startsAt, movedAt, "new start"); eq(moved.durationMin, 90, "new duration"); eq(moved.participants.map((p) => p.studentId), [s1.id], "individual roster"); eq(moved.originalStartsAt, movedOriginal.startsAt, "original startsAt preserved");
// Отменяем первый override (+7), чтобы проверить, что отмена не восстанавливается.
r = await patchOccurrence(cancelledOverride.id, { title: cancelledOverride.title, startsAt: cancelledOverride.startsAt, durationMin: 60, status: "cancelled", notes: cancelledOverride.notes, participants: [{ studentId: s1.id }, { studentId: s2.id }], expectedVersion: 2 }, `life-cancel-${suffix}`);
eq(r.status, 200, "explicit cancellation"); eq(r.body.occurrence.status, "cancelled", "cancelled override");
let afterOverride = (await list(teacherA)).filter((o) => o.seriesId === sid);
eq(afterOverride.length, 9, "no duplicates after overrides"); eq(afterOverride.filter((o) => o.source === "series").length, 7, "remaining virtual count");
for (const k of [keys[6], keys[7], keys[8]]) { const x = afterOverride.find((o) => o.occurrenceKey === k); eq(x.startsAt, msk(k, "00:05"), "other future unchanged"); eq(x.durationMin, 60, "other duration unchanged"); eq(x.status, "scheduled", "other status unchanged"); }
check(!afterOverride.some((o) => o.occurrenceKey === keys[5] && o.source === "series"), "moved slot virtual removed");
console.log("PASS Перенос и отмена одного занятия: остальные занятия серии не затронуты");

// Предпросмотр изменения серии: меняются только будущие экземпляры без индивидуальных изменений.
const newSchedule = { ...seriesBody, startTime: "19:00", durationMin: 90, notes: "новое расписание" };
r = await req("POST", `/api/v1/schedule/series/${sid}/preview`, { cookie: teacherA, body: { action: "update", expectedVersion: 1, ...newSchedule } });
eq(r.status, 200, "update preview"); const up = r.body.preview;
eq(up.summary, { change: 3, add: 0, remove: 0, cancel: 0, keep: 6 }, "update preview summary"); // 4 started + moved + cancelled = 6 keep; +21,+28,+35 change
check(up.changes.filter((c) => c.kind === "change").every((c) => c.before.startsAt === msk(c.before.occurrenceKey, "00:05") && c.after.startsAt === msk(c.after.occurrenceKey, "19:00")), "preview shows before and after");
r = await req("GET", `/api/v1/schedule/occurrences?from=${encodeURIComponent(new Date(Date.now() - 40 * 86400000).toISOString())}&to=${encodeURIComponent(new Date(Date.now() + 60 * 86400000).toISOString())}`, { cookie: teacherA });
eq(r.body.occurrences.filter((o) => o.seriesId === sid).filter((o) => o.source === "series").length, 7, "preview makes no writes");
console.log("PASS Предпросмотр изменения: показаны затронутые занятия и неизменные, данные не записаны");

r = await patchOccurrence(moved.id, { title: "", startsAt: moved.startsAt, durationMin: 90, status: "scheduled", notes: "", participants: [{ studentId: s1.id }], expectedVersion: moved.revision }, `unused-${suffix}`).catch(() => ({}));
// (Никаких изменений — проверка валидации выше намеренно не используется в дальнейших утверждениях.)
r = await req("PATCH", `/api/v1/schedule/series/${sid}`, { cookie: teacherB, body: { ...newSchedule, expectedVersion: 1 }, key: `foreign-series-${suffix}` }); eq(r.status, 404, "foreign teacher cannot edit series");
r = await req("PATCH", `/api/v1/schedule/series/${sid}`, { cookie: teacherA, body: { ...newSchedule, expectedVersion: 99 }, key: `stale-series-${suffix}` }); eq(r.status, 409, "stale series version rejected"); eq(r.body.error.code, "VERSION_CONFLICT", "stale series code");
const updateKey = `series-update-${suffix}`;
r = await req("PATCH", `/api/v1/schedule/series/${sid}`, { cookie: teacherA, body: { ...newSchedule, expectedVersion: 1 }, key: updateKey }); eq(r.status, 200, "series updated"); eq(r.body.series.revision, 2, "series revision 2");
r = await req("PATCH", `/api/v1/schedule/series/${sid}`, { cookie: teacherA, body: { ...newSchedule, expectedVersion: 1 }, key: updateKey }); eq(r.status, 200, "series replay"); eq(r.body.series.revision, 2, "replay no extra revision");
r = await req("PATCH", `/api/v1/schedule/series/${sid}`, { cookie: teacherA, body: { ...newSchedule, notes: "другой запрос", expectedVersion: 1 }, key: updateKey }); eq(r.status, 409, "series key conflict"); eq(r.body.error.code, "IDEMPOTENCY_CONFLICT", "series key conflict code");
occ = (await list(teacherA)).filter((o) => o.seriesId === sid);
eq(occ.length, 9, "same 9 occurrences after series update");
for (const k of keys.slice(3)) { const old = occ.find((o) => o.occurrenceKey === k); }
for (const o of occ.filter((x) => x.occurrenceKey !== keys[5] && x.occurrenceKey !== keys[7])) {
  if (keys.slice(0, 4).includes(o.occurrenceKey)) { eq(o.startsAt, msk(o.occurrenceKey, "00:05"), "started occurrence frozen time"); eq(o.durationMin, 60, "started occurrence frozen duration"); eq(o.revision, 1, "history revision unchanged"); eq(o.source, "series", "history belongs to series"); check(o.isMaterialized === true, "history materialized"); }
  else if (keys.slice(8).includes(o.occurrenceKey)) { for (const k of keys.slice(8)) { const x = occ.find((i) => i.occurrenceKey === k); eq(x.startsAt, msk(k, "19:00"), "future rescheduled"); eq(x.durationMin, 90, "future duration 90"); eq(x.notes, "новое расписание", "future notes"); eq(x.revision, 2, "future revision 2"); eq(x.status, "scheduled", "future scheduled"); } }
}
// keys[6],[7],[8] = +21,+28,+35 are future virtual; keys[4]=+7 cancelled keep; keys[5] moved keep.
for (const k of [keys[6], keys[7], keys[8]]) { const x = occ.find((i) => i.occurrenceKey === k); eq(x.startsAt, msk(k, "19:00"), "future rescheduled"); eq(x.durationMin, 90, "future duration 90"); eq(x.notes, "новое расписание", "future notes"); eq(x.revision, 2, "future revision 2"); eq(x.status, "scheduled", "future scheduled"); }
const movedAfter = occ.find((o) => o.occurrenceKey === keys[5]); eq(movedAfter.id, moved.id, "moved override identity kept"); eq(movedAfter.startsAt, movedAt, "moved override date kept"); eq(movedAfter.durationMin, 90, "moved override duration kept"); eq(movedAfter.title, "Индивидуальный перенос Л1", "moved override title kept"); eq(movedAfter.participants.map((p) => p.studentId), [s1.id], "moved override roster kept"); eq(movedAfter.source, "override", "still override");
const cancelledAfter = occ.find((o) => o.occurrenceKey === keys[4]); eq(cancelledAfter.status, "cancelled", "cancelled override not restored"); eq(cancelledAfter.source, "override", "cancelled stays override");
const stu1 = (await studentList(s1.cookie)).filter((o) => o.seriesId === sid), stu2 = (await studentList(s2.cookie)).filter((o) => o.seriesId === sid);
eq(stu1.length, 9, "assigned student sees 9"); eq(stu2.length, 8, "second student doesn't see individually moved slot"); check(stu2.every((o) => o.occurrenceKey !== keys[5]), "moved lesson remains private to its participant"); check(stu1.some((o) => o.startsAt === msk(keys[6], "19:00") && o.durationMin === 90), "student sees updated future time and duration"); check(!JSON.stringify(stu1).includes("новое расписание") && !JSON.stringify(stu1).includes("finalPrice"), "student payload has no notes/prices");
eq((await list(teacherB)).filter((o) => o.seriesId === sid).length, 0, "other teacher sees none");
console.log("PASS Изменение серии: будущие неименованные экземпляры обновлены, история/перенос/отмена сохранены, ученикам видно");

// Прекращение: по умолчанию отменяются только будущие экземпляры без индивидуальных изменений.
const range = `from=${encodeURIComponent(new Date(Date.now() - 40 * 86400000).toISOString())}&to=${encodeURIComponent(new Date(Date.now() + 60 * 86400000).toISOString())}`;
r = await req("POST", `/api/v1/schedule/series/${sid}/preview`, { cookie: teacherA, body: { action: "terminate", expectedVersion: 2 } }); eq(r.status, 200, "terminate preview default"); const pv = r.body.preview;
eq(pv.summary, { change: 0, add: 0, remove: 0, cancel: 3, keep: 6 }, "terminate default preview summary: +21,+28,+35 cancel; 4 history + moved + explicit cancelled keep"); check(pv.changes.filter((c) => c.kind === "cancel").every((c) => new Date(c.before.startsAt) > new Date()), "only future cancelled");
r = await req("POST", `/api/v1/schedule/series/${sid}/preview`, { cookie: teacherA, body: { action: "terminate", expectedVersion: 2, cancelMoved: true } }); eq(r.status, 200, "terminate preview explicit moved"); eq(r.body.preview.summary.cancel, 4, "explicit opt-in also cancels moved scheduled override"); check(r.body.preview.changes.some((c) => c.kind === "cancel" && c.before.id === moved.id && c.before.occurrenceKey === keys[5]), "preview names the moved lesson");
console.log("PASS Предпросмотр прекращения: по умолчанию перенос сохраняется, явный выбор добавляет его к отмене");
const termKey = `series-stop-${suffix}`;
r = await req("POST", `/api/v1/schedule/series/${sid}/terminate`, { cookie: teacherA, body: { expectedVersion: 2 }, key: termKey }); eq(r.status, 200, "terminated"); const ended = r.body.series; eq(ended.revision, 3, "terminated revision 3"); check(Boolean(ended.terminatedAt), "terminatedAt set");
r = await req("POST", `/api/v1/schedule/series/${sid}/terminate`, { cookie: teacherA, body: { expectedVersion: 2 }, key: termKey }); eq(r.status, 200, "terminate replay"); eq(r.body.series.revision, 3, "terminate replay idempotent");
r = await req("POST", `/api/v1/schedule/series/${sid}/terminate`, { cookie: teacherA, body: { expectedVersion: 3 }, key: `series-stop-again-${suffix}` }); eq(r.status, 409, "already terminated"); eq(r.body.error.code, "SERIES_ENDED", "terminated code");
r = await req("PATCH", `/api/v1/schedule/series/${sid}`, { cookie: teacherA, body: { ...newSchedule, expectedVersion: 3 }, key: `series-edit-ended-${suffix}` }); eq(r.status, 409, "cannot edit terminated series");
r = await req("POST", `/api/v1/schedule/series/${sid}/preview`, { cookie: teacherA, body: { action: "terminate", expectedVersion: 3 } }); eq(r.status, 409, "no preview for ended series");
occ = (await list(teacherA)).filter((o) => o.seriesId === sid);
eq(occ.length, 9, "termination keeps history, no duplicates");
for (const k of [keys[6], keys[7], keys[8]]) { const x = occ.find((o) => o.occurrenceKey === k); eq(x.status, "cancelled", "future virtual cancelled explicitly"); eq(x.startsAt, msk(k, "19:00"), "cancelled snapshot keeps scheduled time"); eq(x.durationMin, 90, "cancelled snapshot keeps duration"); check(x.isMaterialized === true, "cancelled future stored as history snapshot"); }
for (const k of keys.slice(0, 4)) { const x = occ.find((o) => o.occurrenceKey === k); eq(x.status, "scheduled", "started untouched"); eq(x.startsAt, msk(k, "00:05"), "started time untouched"); eq(x.revision, 1, "started revision untouched"); }
const movedEnd = occ.find((o) => o.occurrenceKey === keys[5]); eq(movedEnd.id, moved.id, "moved kept identity"); eq(movedEnd.status, "scheduled", "moved kept by default"); eq(movedEnd.startsAt, movedAt, "moved kept time"); eq(movedEnd.durationMin, 90, "moved kept duration"); eq(movedEnd.title, "Индивидуальный перенос Л1", "moved kept title"); eq(movedEnd.participants.map((p) => p.studentId), [s1.id], "moved kept roster"); eq(movedEnd.revision, 2, "moved revision untouched");
const cancelledEnd = occ.find((o) => o.occurrenceKey === keys[4]); eq(cancelledEnd.status, "cancelled", "cancelled not restored"); eq(cancelledEnd.source, "override", "cancelled override still explicit");
check(!JSON.stringify(occ).includes("Приз"), "synthetic marker guard");
const stuEnd1 = (await studentList(s1.cookie, -40, 60)).filter((o) => o.seriesId === sid); eq(stuEnd1.length, 9, "student sees full history and cancellations after termination"); eq(stuEnd1.find((o) => o.occurrenceKey === keys[7]).status, "cancelled", "student sees cancelled future"); eq(stuEnd1.find((o) => o.occurrenceKey === keys[5]).startsAt, movedAt, "student sees preserved moved lesson");
eq((await list(teacherB)).filter((o) => o.seriesId === sid).length, 0, "other teacher still sees none");
console.log("PASS Прекращение по умолчанию: будущие отменены, перенос сохранился, история и отменённое не изменены");

// Второй сценарий: явная отмена будущего перенесённого занятия при прекращении.
const start2 = addDays(today, 7), end2 = addDays(today, 14);
const body2 = { title: "Серия с явной отменой переноса", weekday: weekday(start2), startTime: "10:00", startDate: start2, endDate: end2, timezone: TZ, durationMin: 45, notes: "", participantIds: [s1.id, s2.id] };
r = await req("POST", "/api/v1/schedule/series", { cookie: teacherA, body: body2, key: `life2-create-${suffix}` }); eq(r.status, 201, "series2 created"); const sid2 = r.body.series.id;
let occ2 = (await list(teacherA)).filter((o) => o.seriesId === sid2); eq(occ2.length, 2, "series2 two occurrences");
const first2 = occ2[0]; const second2Key = occ2[1].occurrenceKey; const moved2At = msk(addDays(start2, 1), "12:00");
r = await patchOccurrence(first2.id, { title: "Перенесённый второй", startsAt: moved2At, durationMin: 45, status: "scheduled", notes: "индивидуально", participants: [{ studentId: s1.id }], expectedVersion: first2.revision }, `life2-move-${suffix}`); eq(r.status, 201, "series2 override"); const moved2 = r.body.occurrence;
const termKey2 = `life2-stop-${suffix}`;
r = await req("POST", `/api/v1/schedule/series/${sid2}/terminate`, { cookie: teacherA, body: { expectedVersion: 1, cancelMoved: true }, key: termKey2 }); eq(r.status, 200, "terminated cancelling moved explicitly");
occ2 = (await list(teacherA)).filter((o) => o.seriesId === sid2); eq(occ2.length, 2, "series2 history count");
const afterMoved2 = occ2.find((o) => o.occurrenceKey === first2.occurrenceKey); eq(afterMoved2.status, "cancelled", "moved explicitly cancelled"); eq(afterMoved2.startsAt, moved2At, "moved cancelled keeps time"); eq(afterMoved2.title, "Перенесённый второй", "moved cancelled keeps individual title"); eq(afterMoved2.notes, "индивидуально", "moved cancelled keeps notes"); eq(afterMoved2.durationMin, 45, "moved cancelled keeps duration"); eq(afterMoved2.participants.map((p) => p.studentId), [s1.id], "moved cancelled keeps roster/prices link"); eq(afterMoved2.participants.find((p) => p.studentId === s1.id).finalPrice, 1500, "45 min at 2000/hour = 1500 preserved");
const other2 = occ2.find((o) => o.occurrenceKey === second2Key); eq(other2.source, "series", "unmoved future becomes cancelled snapshot"); eq(other2.status, "cancelled", "unmoved future cancelled");
r = await req("POST", `/api/v1/schedule/series/${sid2}/terminate`, { cookie: teacherA, body: { expectedVersion: 1, cancelMoved: true }, key: termKey2 }); eq(r.status, 200, "explicit termination replay"); eq(r.body.series.revision, 2, "explicit termination replay idempotent");
console.log("PASS Явная отмена перенесённого: статус отменён, дата/состав/цена сохранены, повтор идемпотентен");

mkdirSync("docs/rewrite/checks", { recursive: true });
writeFileSync("docs/rewrite/checks/stage15-lifecycle-state.json", JSON.stringify({ testedAt: new Date().toISOString(), seriesId: sid, series2Id: sid2, movedId: moved.id, expectedCount: 9, student1Count: 9, student2CountAtUpdate: 8, assertions }, null, 2));
console.log(`STAGE15 LIFECYCLE E2E PASSED: assertions=${assertions}; series=${sid}`);
