import pg from "pg";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile, copyFile, stat } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import assert from "node:assert/strict";

const target = process.env.RESTORE_TARGET_URL;
if (!target) throw new Error("RESTORE_TARGET_URL is required");
if (!process.env.RESTORE_BACKUP_DIR || !process.env.RESTORE_FILES_TO) throw new Error("RESTORE_BACKUP_DIR and RESTORE_FILES_TO are required");
const dir = resolve(process.env.RESTORE_BACKUP_DIR), filesTo = resolve(process.env.RESTORE_FILES_TO);
const hash = async p => createHash("sha256").update(await readFile(p)).digest("hex");
const manifest = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8"));
assert.equal(manifest.format, "tutor-flow-server-backup/v1", "backup format");
const dump = join(dir, manifest.dump.file);
assert.equal((await stat(dump)).size, manifest.dump.size, "dump size");
assert.equal(await hash(dump), manifest.dump.sha256, "dump checksum");
for (const f of manifest.homework.files) {
  const full = join(dir, "files", ...f.relativePath.split("/"));
  assert.equal((await stat(full)).size, f.size, `backup file size ${f.relativePath}`);
  assert.equal(await hash(full), f.sha256, `backup file checksum ${f.relativePath}`);
}
const pool = new pg.Pool({ connectionString: target });
try {
  // Restore is allowed only into a freshly created empty database. No automatic overwrite/drop.
  const existing = (await pool.query("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname='public'")).rows[0].n;
  if (existing !== 0) throw new Error("Target database is not empty; restore requires a fresh database");
  await mkdir(dirname(filesTo), { recursive: true });
  try { if ((await readdir(filesTo)).length) throw new Error("Files destination must be empty or absent"); }
  catch (e) { if (e.code !== "ENOENT") throw e; }
  const r = spawnSync("pg_restore", ["--no-owner", "--no-privileges", "--exit-on-error", "--dbname", target, dump], { encoding: "utf8" });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`pg_restore exited ${r.status}; stderr withheld to protect connection details`);
  const actual = (await pool.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows.map(x => x.tablename);
  assert.deepEqual(actual, manifest.tables.map(t => t.name), "table set");
  for (const t of manifest.tables) {
    const quoted = '"' + t.name.replaceAll('"', '""') + '"';
    const n = Number((await pool.query(`SELECT count(*)::int AS n FROM ${quoted}`)).rows[0].n);
    assert.equal(n, t.rowCount, `row count ${t.name}`);
  }
  for (const f of manifest.homework.files) {
    const dest = join(filesTo, ...f.relativePath.split("/"));
    assert.ok(!relative(filesTo, dest).startsWith(".."), "path traversal in manifest");
    await mkdir(dirname(dest), { recursive: true });
    await copyFile(join(dir, "files", ...f.relativePath.split("/")), dest);
    assert.equal(await hash(dest), f.sha256, `restored file checksum ${f.relativePath}`);
  }
  const report = { verifiedAt: new Date().toISOString(), format: manifest.format, sourceCreatedAt: manifest.createdAt, tables: manifest.tables.length, rows: manifest.tables.reduce((a, t) => a + t.rowCount, 0), files: manifest.homework.files.length, dumpSha256: manifest.dump.sha256, checksumsVerified: true };
  await writeFile(process.env.RESTORE_REPORT || join(dir, "restore-report.json"), JSON.stringify(report, null, 2));
  console.log(`SERVER RESTORE VERIFIED tables=${report.tables} rows=${report.rows} files=${report.files} checksumsVerified=true`);
} finally { await pool.end(); }
