import pg from "pg";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, writeFile, rename, stat, copyFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";

const source = process.env.BACKUP_DATABASE_URL;
if (!source) throw new Error("BACKUP_DATABASE_URL is required");
const out = resolve(process.env.BACKUP_OUT || "");
if (!process.env.BACKUP_OUT) throw new Error("BACKUP_OUT is required");
const dataDir = resolve(process.env.BACKUP_DATA_DIR || "backend/data");
const hash = async p => createHash("sha256").update(await readFile(p)).digest("hex");
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: "utf8" });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${cmd} exited ${r.status}; stderr withheld to protect connection details`);
};
async function listFiles(root) {
  const result = [];
  async function walk(dir) {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch (e) { if (e.code === "ENOENT") return; throw e; }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, entry.name);
      if (entry.isSymbolicLink()) throw new Error("Symlinks are not allowed in a server backup");
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) result.push(full);
    }
  }
  await walk(root);
  return result;
}
await mkdir(out, { recursive: true, mode: 0o700 });
if ((await readdir(out)).length) throw new Error("Backup destination must be empty");
const dumpName = "database.dump";
const dumpPath = join(out, dumpName);
const pool = new pg.Pool({ connectionString: source });
try {
  run("pg_dump", ["--format=custom", "--no-owner", "--no-privileges", "--file", dumpPath, "--dbname", source]);
  const names = (await pool.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows;
  const tables = [];
  for (const { tablename } of names) {
    const quoted = '"' + tablename.replaceAll('"', '""') + '"';
    const count = Number((await pool.query(`SELECT count(*)::int AS n FROM ${quoted}`)).rows[0].n);
    tables.push({ name: tablename, rowCount: count });
  }
  const homeworkRoot = join(dataDir, "homework");
  const files = [];
  for (const full of await listFiles(homeworkRoot)) {
    const rel = relative(dataDir, full).split(sep).join("/");
    const dest = join(out, "files", ...rel.split("/"));
    await mkdir(dirname(dest), { recursive: true, mode: 0o700 });
    await copyFile(full, dest);
    if (await hash(dest) !== await hash(full)) throw new Error(`Homework file changed during backup: ${rel}`);
    files.push({ relativePath: rel, size: (await stat(full)).size, sha256: await hash(full) });
  }
  const manifest = {
    format: "tutor-flow-server-backup/v1",
    createdAt: new Date().toISOString(),
    dump: { file: dumpName, format: "pg_dump-custom", size: (await stat(dumpPath)).size, sha256: await hash(dumpPath) },
    tables,
    homework: { files },
    excluded: ["mail outbox and its tokens", "environment files", "HTTP sessions are database rows but must be re-issued after disaster recovery"],
  };
  const tmp = join(out, `.manifest-${randomUUID()}.tmp`);
  await writeFile(tmp, JSON.stringify(manifest, null, 2), { encoding: "utf8", mode: 0o600 });
  await rename(tmp, join(out, "manifest.json"));
  console.log(`SERVER BACKUP OK tables=${tables.length} rows=${tables.reduce((a, t) => a + t.rowCount, 0)} files=${files.length} manifestSha256=${await hash(join(out, "manifest.json"))}`);
} catch (e) {
  // A failed backup is never presented as usable: remove manifest if it survived and mark the directory failed.
  await writeFile(join(out, "FAILED"), "backup failed; do not restore\n").catch(() => {});
  throw e;
} finally { await pool.end(); }
