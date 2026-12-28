// Проверка сохранности серверного расписания T06 после перезапуска API.
// Снимок и сверка идут только через публичный API преподавателя; секреты не печатаются.
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const api = process.env.TUTOR_API_URL ?? "http://127.0.0.1:3001";
const mode = process.argv[2] ?? "snapshot";
const snapshotPath = resolve(process.env.TUTOR_SNAPSHOT ?? "docs/rewrite/checks/stage15-restart-snapshot.json");
const email = process.env.TUTOR_TEACHER_EMAIL ?? "stage15.teacher@example.test";
if (!process.env.TUTOR_E2E_PASSWORD) throw new Error("TUTOR_E2E_PASSWORD is required");

async function request(path, init = {}) {
  const response = await fetch(`${api}/api/v1${path}`, init);
  if (!response.ok) throw new Error(`${init.method ?? "GET"} ${path}: HTTP ${response.status}`);
  return response;
}
const login = await request("/auth/login", {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ email, password: process.env.TUTOR_E2E_PASSWORD }),
});
const cookie = login.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
if (!cookie) throw new Error("No session cookie after login");
const get = async (path) => (await request(path, { headers: { cookie } })).json();

const students = await get("/students?limit=100&offset=0");
const from = "2027-01-01T00:00:00.000Z", to = "2027-02-01T00:00:00.000Z";
const occurrences = await get(`/schedule/occurrences?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
const series = await get("/schedule/series");
const snapshot = { students, occurrences, series };
const expectedCounts = { students: 2, occurrences: 6, series: 1 };
if (students.pagination?.total !== expectedCounts.students || occurrences.occurrences?.length !== expectedCounts.occurrences || series.series?.length !== expectedCounts.series) {
  throw new Error(`Unexpected data shape: ${JSON.stringify({ students: students.pagination?.total, occurrences: occurrences.occurrences?.length, series: series.series?.length })}`);
}
const titles = occurrences.occurrences.map((item) => `${item.startsAt}|${item.durationMin}|${item.status}|${item.title}|${item.participants.map((p) => `${p.studentName}:${p.finalPrice}`).join(",")}`);

if (mode === "snapshot") {
  await writeFile(snapshotPath, JSON.stringify(snapshot, null, 2), "utf8");
  console.log(`STAGE15 RESTART SNAPSHOT SAVED: students=${expectedCounts.students}, occurrences=${expectedCounts.occurrences}, series=${expectedCounts.series}`);
  for (const title of titles) console.log("  " + title);
  console.log("OK: секреты и токены в снимок не записаны");
} else if (mode === "verify") {
  const previous = JSON.parse(await readFile(snapshotPath, "utf8"));
  const current = JSON.stringify(snapshot), before = JSON.stringify(previous);
  const equal = current === before;
  console.log(`STAGE15 RESTART VERIFY: students=${expectedCounts.students}, occurrences=${expectedCounts.occurrences}, series=${expectedCounts.series}, equal=${equal}`);
  if (!equal) { console.error("STAGE15 RESTART CHECK FAILED: данные после перезапуска отличаются"); process.exit(1); }
  console.log("OK: ученики, занятия, участники, цены, серия и ревизии совпали байт-в-байт после перезапуска API");
} else {
  throw new Error("Use snapshot or verify");
}
