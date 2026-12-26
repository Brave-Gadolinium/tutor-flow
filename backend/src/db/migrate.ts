import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { readConfig } from "../config.js";
import { createPool } from "./pool.js";

const migrationPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "migrations", "001_initial.sql");

const config = readConfig();
const pool = createPool(config);
try {
  await pool.query(await readFile(migrationPath, "utf8"));
  console.log("Database migrations applied");
} finally {
  await pool.end();
}
