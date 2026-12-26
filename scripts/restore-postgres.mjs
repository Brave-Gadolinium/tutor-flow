import { stat } from "node:fs/promises";
import { spawn } from "node:child_process";

if (process.env.CONFIRM_RESTORE !== "YES") throw new Error("CONFIRM_RESTORE=YES is required before restoring a database");
const databaseUrl = process.env.DATABASE_URL;
const backupPath = process.argv[2];
if (!databaseUrl) throw new Error("DATABASE_URL is required");
if (!backupPath) throw new Error("A backup path is required");
await stat(backupPath);

await new Promise((resolve, reject) => {
  const child = spawn("pg_restore", ["--clean", "--if-exists", "--no-owner", "--dbname", databaseUrl, backupPath], { stdio: "inherit" });
  child.once("error", reject);
  child.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`pg_restore exited with ${code}`))));
});
console.log(`Restore completed from ${backupPath}`);
