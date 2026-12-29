import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const flags = {
  VITE_REWRITE_STUDENT_FORM: "1",
  VITE_REWRITE_SHELL: "1",
};
const env = { ...process.env, ...flags };

function run(label, script, args) {
  console.log(`\n[build:rewrite] ${label}`);
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    env,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
run("полная проверка типов (tsc -b)", path.join(root, "node_modules/typescript/bin/tsc"), ["-b", "--pretty", "false"]);
run("production-сборка новых оболочек (vite build)", path.join(root, "node_modules/vite/bin/vite.js"), ["build"]);

const lockSha256 = createHash("sha256")
  .update(readFileSync(path.join(root, "package-lock.json")))
  .digest("hex");
const info = {
  artifact: "tutor-flow-pilot",
  version: pkg.version,
  flags: { rewriteStudentForm: true, rewriteShell: true },
  node: process.version,
  packageManager: pkg.packageManager ?? null,
  lockSha256,
};
writeFileSync(path.join(root, "dist", "build-info.json"), `${JSON.stringify(info, null, 2)}\n`);
function listFiles(dir, prefix = "") {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    return entry.isDirectory() ? listFiles(path.join(dir, entry.name), relative) : [relative];
  });
}
const integrity = listFiles(path.join(root, "dist"))
  .filter((file) => file !== "SHA256SUMS.txt")
  .sort()
  .map((file) => `${createHash("sha256").update(readFileSync(path.join(root, "dist", file))).digest("hex")}  ${file}`);
writeFileSync(path.join(root, "dist", "SHA256SUMS.txt"), `${integrity.join("\n")}\n`);
console.log(`\n[build:rewrite] готово: dist/ (новый диалог и оболочка включены; метаданные — dist/build-info.json; SHA256SUMS.txt — ${integrity.length} файлов)`);
