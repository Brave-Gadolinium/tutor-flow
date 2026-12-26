import { readdir, readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";

const assets = await readdir("dist/assets");
const entryFiles = assets.filter((file) => /^index-[^/]+\.(js|css)$/.test(file));
const budgets = { js: 180 * 1024, css: 220 * 1024 };
const failures = [];

for (const file of entryFiles) {
  const extension = file.endsWith(".js") ? "js" : "css";
  const bytes = await readFile(`dist/assets/${file}`);
  const compressedBytes = gzipSync(bytes).byteLength;
  console.log(`${file}: ${compressedBytes} bytes gzip (budget ${budgets[extension]})`);
  if (compressedBytes > budgets[extension]) failures.push(`${file} exceeds ${extension} budget`);
}

if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exitCode = 1;
}
