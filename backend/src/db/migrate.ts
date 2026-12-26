import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { readConfig } from "../config.js";
import { createPool } from "./pool.js";

const migrationDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "migrations");

const config = readConfig();
const pool = createPool(config);
try {
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);
  const files = (await readdir(migrationDir)).filter((file) => file.endsWith(".sql")).sort();
  for (const file of files) {
    const alreadyApplied = await pool.query("SELECT 1 FROM schema_migrations WHERE version = $1", [file]);
    if (alreadyApplied.rowCount) continue;
    await pool.query("BEGIN");
    try {
      await pool.query(await readFile(path.join(migrationDir, file), "utf8"));
      await pool.query("INSERT INTO schema_migrations (version) VALUES ($1)", [file]);
      await pool.query("COMMIT");
      console.log(`Applied ${file}`);
    } catch (error) {
      await pool.query("ROLLBACK");
      throw error;
    }
  }
  console.log("Database migrations applied");
} finally {
  await pool.end();
}
