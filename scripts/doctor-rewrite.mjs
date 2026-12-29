import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const requireFromRoot = createRequire(path.join(root, "package.json"));
const failures = [];
const warnings = [];

function ok(message) { console.log(`  [OK]   ${message}`); }
function fail(message) { failures.push(message); console.log(`  [FAIL] ${message}`); }
function warn(message) { warnings.push(message); console.log(`  [WARN] ${message}`); }

console.log("Tutor Flow — диагностика окружения нового пилота");
console.log(`Каталог проекта: ${root}`);
console.log(`Node: ${process.version}, платформа: ${process.platform}/${process.arch}`);

const expectedNode = existsSync(path.join(root, ".node-version"))
  ? readFileSync(path.join(root, ".node-version"), "utf8").trim()
  : null;
if (expectedNode && process.version === `v${expectedNode}`) ok(`Node соответствует .node-version (${expectedNode})`);
else if (expectedNode) fail(`Ожидается Node ${expectedNode} (.node-version), установлен ${process.version}`);

const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const lock = JSON.parse(readFileSync(path.join(root, "package-lock.json"), "utf8"));
const lockRoot = lock.packages?.[""];
if (lock.lockfileVersion === 3 && lockRoot) ok("package-lock.json: lockfileVersion 3");
else fail("package-lock.json отсутствует или имеет неожиданный формат");

for (const group of ["dependencies", "devDependencies"]) {
  const declared = pkg[group] ?? {};
  const locked = lockRoot?.[group] ?? {};
  const same = JSON.stringify(Object.entries(declared).sort()) === JSON.stringify(Object.entries(locked).sort());
  if (same) ok(`package.json ↔ package-lock.json: ${group} совпадают`);
  else fail(`package.json и package-lock.json расходятся в ${group}; выполните npm install и проверьте diff lockfile`);
}

let npmVersion = null;
const ua = process.env.npm_config_user_agent ?? "";
const npmMatch = /npm\/(\d+\.\d+\.\d+)/.exec(ua);
if (npmMatch) {
  npmVersion = npmMatch[1];
  if (/^11\./.test(npmVersion)) ok(`npm ${npmVersion} (ожидается ветка 11.x, точная версия — 11.21.3)`);
  else fail(`Ожидается npm 11.x (проверено 11.21.3), найден ${npmVersion}; запускайте через npm run doctor:rewrite`);
} else {
  warn("Версия npm не определена; запускайте npm run doctor:rewrite");
}

const lockPackages = lock.packages ?? {};
let missing = 0;
let mismatched = 0;
for (const name of Object.keys({ ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) })) {
  const locked = lockPackages[`node_modules/${name}`]?.version;
  const installedPath = path.join(root, "node_modules", name, "package.json");
  if (!existsSync(installedPath)) {
    console.log(`  [FAIL] не установлен пакет ${name} (в lockfile ${locked ?? "?"})`);
    missing += 1;
    continue;
  }
  const installed = JSON.parse(readFileSync(installedPath, "utf8")).version;
  if (installed !== locked) {
    console.log(`  [FAIL] ${name}: установлен ${installed}, в lockfile ${locked}`);
    mismatched += 1;
  }
}
if (missing === 0 && mismatched === 0) ok(`Прямые зависимости соответствуют lockfile (${Object.keys({ ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) }).length})`);
else fail(`Зависимости не соответствуют lockfile: отсутствуют ${missing}, версии расходятся ${mismatched}; выполните npm ci в чистом каталоге`);

try {
  const { chromium } = requireFromRoot("@playwright/test");
  const executable = chromium.executablePath();
  if (executable && existsSync(executable)) ok(`Chromium Playwright установлен: ${executable}`);
  else fail("Chromium Playwright не найден; выполните npx playwright install chromium (или задайте PLAYWRIGHT_BROWSERS_PATH)");
} catch (error) {
  fail(`Не удалось проверить Chromium Playwright: ${error instanceof Error ? error.message : String(error)}`);
}

const dist = path.join(root, "dist");
const infoPath = path.join(dist, "build-info.json");
if (existsSync(path.join(dist, "index.html")) && existsSync(infoPath)) {
  const info = JSON.parse(readFileSync(infoPath, "utf8"));
  if (info.flags?.rewriteStudentForm === true && info.flags?.rewriteShell === true) ok("dist собран с новым диалогом и новой оболочкой");
  else fail("dist не содержит включённых новых флагов; выполните npm run build:rewrite");
  if (info.version === pkg.version) ok(`Версия сборки dist: ${info.version}`);
  else fail(`Версия dist (${info.version}) не совпадает с package.json (${pkg.version})`);
  const current = createHash("sha256").update(readFileSync(path.join(root, "package-lock.json"))).digest("hex");
  if (current === info.lockSha256) ok("dist собран из текущего package-lock.json");
  else warn("package-lock.json изменился после сборки dist; пересоберите npm run build:rewrite");
  const manifestPath = path.join(dist, "SHA256SUMS.txt");
  if (existsSync(manifestPath)) {
    let checked = 0;
    let bad = 0;
    for (const line of readFileSync(manifestPath, "utf8").split(/\r?\n/).filter(Boolean)) {
      const match = /^([0-9a-f]{64})  (.+)$/.exec(line);
      if (!match) { bad += 1; continue; }
      const filePath = path.join(dist, match[2]);
      if (!existsSync(filePath) || createHash("sha256").update(readFileSync(filePath)).digest("hex") !== match[1]) {
        console.log(`  [FAIL] файл dist не совпадает с SHA256SUMS.txt: ${match[2]}`);
        bad += 1;
      } else checked += 1;
    }
    if (bad === 0 && checked > 0) ok(`Целостность dist по SHA256SUMS.txt подтверждена (${checked} файлов)`);
    else fail(`Манифест dist не совпадает с файлами (${bad}); пересоберите npm run build:rewrite`);
  } else {
    fail("В dist нет SHA256SUMS.txt; пересоберите npm run build:rewrite");
  }
} else if (existsSync(dist)) {
  warn("dist существует, но не содержит build-info.json; выполните npm run build:rewrite");
} else {
  warn("dist ещё не собран; для production-предпросмотра выполните npm run build:rewrite");
}

for (const name of ["VITE_REWRITE_STUDENT_FORM", "VITE_REWRITE_SHELL"]) {
  if (process.env[name] !== undefined) warn(`${name}=${process.env[name]} во внешнем окружении; build:rewrite/dev:rewrite выставляют флаги сами`);
}

async function portBusy(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: "127.0.0.1", port });
    const done = (busy) => { socket.destroy(); resolve(busy); };
    socket.setTimeout(400, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}
for (const [port, label] of [[5181, "dev:rewrite"], [5182, "preview:rewrite"]]) {
  if (await portBusy(port)) warn(`127.0.0.1:${port} уже занят (${label}); остановите прежний процесс или учтите, что запуск может не стартовать`);
  else ok(`127.0.0.1:${port} свободен (${label})`);
}

console.log(`\nИтог: ошибок ${failures.length}, предупреждений ${warnings.length}`);
if (failures.length > 0) {
  console.log("Диагностика: устраните FAIL и повторите npm run doctor:rewrite. См. docs/rewrite/LOCAL_SETUP.md.");
  process.exitCode = 1;
}
