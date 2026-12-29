// Stage 58: матрица браузеров для функции «Теория и мини-тест» (Chromium, Firefox, WebKit).
// Каждый движок прогоняет ОДИН И ТОТ ЖЕ scripts/stage55-browser-e2e.mjs без ослабления проверок:
//   STAGE58_ENGINE=<engine> STAGE58_MATRIX=1 node scripts/stage55-browser-e2e.mjs
// Отчёты/скриншоты/логи: docs/rewrite/checks/stage58/<engine>/ ; сводка: docs/rewrite/checks/stage58-browsers.txt
// Запуск: PLAYWRIGHT_BROWSERS_PATH=D:/Tutor-stage10-home/ms-playwright node scripts/stage58-browser-matrix.mjs
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile, access } from "node:fs/promises";
import path from "node:path";

const ROOT = process.cwd();
const OUT = "docs/rewrite/checks/stage58";
const SUMMARY = "docs/rewrite/checks/stage58-browsers.txt";
const ENGINES = (process.env.STAGE58_ENGINES ?? "chromium,firefox,webkit").split(",").map((s) => s.trim()).filter(Boolean);
const PER_ENGINE_TIMEOUT_MS = Number(process.env.STAGE58_ENGINE_TIMEOUT_MS ?? 300000);
const ONLY = process.env.STAGE58_ONLY ?? ""; // подстрока для фильтра шагов: например "Ученик" — для отладки, в финальном прогоне пусто

const startedAt = new Date().toISOString();
const lines = [];
const log = (m) => { const s = `[${new Date().toISOString()}] ${m}`; lines.push(s); console.log(s); };
const results = [];

function runEngine(engine) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const env = { ...process.env, STAGE58_ENGINE: engine, STAGE58_MATRIX: "1" };
    delete env.STAGE58_ONLY;
    const child = spawn(process.execPath, ["scripts/stage55-browser-e2e.mjs"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let out = ""; let err = "";
    child.stdout.on("data", (d) => { out += d.toString(); process.stdout.write(`[${engine}] ${d}`); });
    child.stderr.on("data", (d) => { err += d.toString(); process.stderr.write(`[${engine}:err] ${d}`); });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; try { child.kill(); } catch { /* ignore */ } }, PER_ENGINE_TIMEOUT_MS);
    child.on("error", (e) => { err += `\nspawn error: ${e.message}`; });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ engine, code: timedOut ? null : code, timedOut, durationMs: Date.now() - t0, signal: null, stdout: out, stderr: err });
    });
  });
}

async function exists(p) { try { await access(p); return true; } catch { return false; } }

for (const engine of ENGINES) {
  const dir = path.join(OUT, engine);
  await mkdir(dir, { recursive: true });
  log(`START ${engine}: scripts/stage55-browser-e2e.mjs (STAGE58_MATRIX=1)`);
  const startedBeforeMs = Date.now();
  const r = await runEngine(engine);
  await writeFile(path.join(dir, "run.stdout.log"), r.stdout, "utf8");
  await writeFile(path.join(dir, "run.stderr.log"), r.stderr, "utf8");
  let report = null; let reportError = null;
  try { report = JSON.parse(await readFile(path.join(dir, "stage55-browser-e2e.json"), "utf8")); } catch (e) { reportError = String(e.message); }
  // Отчёт мог остаться от прошлого прогона: доверяем ему, только если он новее старта движка.
  const fresh = report && Date.parse(report.startedAt) >= startedBeforeMs - 2000;
  const shots = (await Promise.all(["teacher-editor-1440.png", "student-theory-390.png", "student-result-390.png"].map(async (n) => (await exists(path.join(dir, "shots", n))) ? n : null))).filter(Boolean);
  const axe = report?.axe ?? []; const overflow = report?.overflow ?? [];
  const entry = {
    engine, status: r.code === 0 && fresh && report?.ok === true ? "PASS" : r.timedOut ? "TIMEOUT" : fresh && report?.failure ? "FAIL" : "NO-RUN",
    exitCode: r.code, timedOut: r.timedOut, durationMs: r.durationMs, reportFresh: Boolean(fresh), reportError,
    checks: report?.checksCount ?? null, steps: report?.milestones?.length ?? null,
    axe: axe.map((a) => ({ label: a.label, vp: a.viewport, total: a.violationCount, serious: a.seriousOrCritical, seriousOrCritical: a.seriousOrCritical, ids: a.violations.map((v) => v.id) })),
    overflow: overflow.map((o) => ({ label: o.label, vp: o.viewport, ok: o.ok })),
    screenshots: shots, failure: report?.failure ?? null,
    axeViolations: axe.filter((a) => a.violationCount > 0).map((a) => ({ label: a.label, vp: a.viewport, violations: a.violations })),
    consoleErrors: report?.consoleErrors ?? null, pageErrors: report?.pageErrors ?? null,
    stderrTail: r.stderr.trim().split("\n").slice(-6).join("\n").slice(0, 1500),
  };
  results.push(entry);
  log(`END ${engine}: status=${entry.status} exit=${entry.exitCode} durationMs=${entry.durationMs} checks=${entry.checks} axeSerious=${axe.reduce((n, a) => n + a.seriousOrCritical, 0)} overflowFail=${overflow.filter((o) => !o.ok).length}${entry.failure ? ` failure="${entry.failure.step}: ${entry.failure.message}"` : ""}`);
  if (entry.status !== "PASS" && r.stderr.trim()) log(`stderr(${engine}): ${entry.stderrTail}`);
}

const finishedAt = new Date().toISOString();
const summary = {
  stage: 58, kind: "theory-ui-browser-matrix", startedAt, finishedAt,
  command: "PLAYWRIGHT_BROWSERS_PATH=D:/Tutor-stage10-home/ms-playwright node scripts/stage58-browser-matrix.mjs",
  note: "Один и тот же scripts/stage55-browser-e2e.mjs (без ослабления проверок) запускается для каждого движка через STAGE58_ENGINE; отчёты каждого движка — в docs/rewrite/checks/stage58/<engine>/.",
  engines: results, passed: results.filter((r) => r.status === "PASS").length, total: results.length,
};
const outDir = OUT; await mkdir(outDir, { recursive: true });
await writeFile(path.join(outDir, "browsers-matrix.json"), JSON.stringify(summary, null, 2) + "\n", "utf8");
const txt = [];
txt.push("Stage 58 — матрица браузеров для функции «Теория и мини-тест» (реальный UI, без ослабления проверок)");
txt.push(`startedAt: ${startedAt}`);
txt.push(`finishedAt: ${finishedAt}`);
txt.push("команда: PLAYWRIGHT_BROWSERS_PATH=D:/Tutor-stage10-home/ms-playwright STAGE58_ONLY=\"\" node scripts/stage58-browser-matrix.mjs");
txt.push("скрипт: scripts/stage55-browser-e2e.mjs (STAGE58_ENGINE=<engine>, STAGE58_MATRIX=1); стенд: preview :5183 → backend :3108, БД tutor_flow_stand_ui");
txt.push("");
for (const r of results) {
  txt.push(`${r.engine.toUpperCase()}: ${r.status}${r.engine === "chromium" && r.status === "PASS" ? "   (живой эталон; тот же сценарий, что и stage55 chromium)" : ""}`);
  txt.push(`  exitCode: ${r.exitCode ?? "null (timeout)"}; длительность: ${r.durationMs} мс; проверок пройдено: ${r.checks ?? "—"}; шагов: ${r.steps ?? "—"}; отчёт свежий: ${r.reportFresh}`);
  txt.push(`  axe (serious/critical суммарно): ${r.axe.reduce((n, a) => n + a.seriousOrCritical, 0)}; axe-записей: ${r.axe.length}; всего правил с замечаниями: ${r.axe.reduce((n, a) => n + (a.total ?? 0), 0)}`);
  for (const a of r.axe) txt.push(`    axe ${a.vp}: ${a.total} (serious ${a.serious}${a.ids.length ? "; " + a.ids.join(", ") : ""}) — ${a.label}`);
  txt.push(`  overflow: ${r.overflow.filter((o) => o.ok).length}/${r.overflow.length} ok`);
  for (const o of r.overflow) txt.push(`    overflow ${o.vp}: ${o.ok ? "ok" : "FAIL"} — ${o.label}`);
  txt.push(`  скриншоты: ${r.screenshots.length ? r.screenshots.map((s) => `docs/rewrite/checks/stage58/${r.engine}/shots/${s}`).join(", ") : "нет"}`);
  if (r.failure) txt.push(`  FAILURE: step="${r.failure.step}" message="${r.failure.message}"`);
  if (r.reportError) txt.push(`  reportError: ${r.reportError}`);
  if (r.status !== "PASS" && r.stderrTail) txt.push(`  stderr tail: ${r.stderrTail.replace(/\n/g, " | ")}`);
  if (r.consoleErrors) txt.push(`  console errors: teacher=${JSON.stringify(r.consoleErrors.teacher)} student=${JSON.stringify(r.consoleErrors.student)}`);
  txt.push("");
}
txt.push(`ИТОГО: ${summary.passed}/${summary.total} PASS`);
txt.push("");
txt.push("Детали по каждому движку: docs/rewrite/checks/stage58/<engine>/stage55-browser-e2e.txt (полный лог), stage55-browser-e2e.json (все проверки), browser-report.json (копия), run.stdout.log / run.stderr.log.");
await writeFile(SUMMARY, txt.join("\n") + "\n", "utf8");
log(`SUMMARY ${SUMMARY}: ${summary.passed}/${summary.total} PASS`);
if (summary.passed !== summary.total) process.exitCode = 1;
