import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { spawn } from "node:child_process";

const databaseUrl = process.env.DATABASE_URL;
const output = process.argv[2] ?? `backups/tutor-flow-${new Date().toISOString().replaceAll(/[:.]/g, "-")}.dump`;
if (!databaseUrl) throw new Error("DATABASE_URL is required");
await mkdir(dirname(output), { recursive: true });

await new Promise((resolve, reject) => {
  const child = spawn("pg_dump", ["--format=custom", "--no-owner", "--file", output, databaseUrl], { stdio: "inherit" });
  child.once("error", reject);
  child.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`pg_dump exited with ${code}`))));
});
console.log(`Backup written to ${output}`);
