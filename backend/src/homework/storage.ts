import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { HttpError } from "../http/httpError.js";

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_FILES = 3;

export interface UploadInput { name: string; mimeType: string; dataBase64: string }
export interface StoredFile { key: string; name: string; mimeType: string; sizeBytes: number; sha256: string }

const TYPES: Record<string, string> = {
  "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif",
  "application/pdf": "pdf", "text/plain": "txt", "text/csv": "csv",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "zip",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "zip",
};

function storageDir(): string {
  return path.resolve(process.env.HOMEWORK_STORAGE_DIR?.trim() || path.join(process.cwd(), "backend", "data", "homework"));
}

function matchesMagic(mime: string, b: Buffer): boolean {
  const ascii = (s: string) => b.subarray(0, s.length).toString("latin1") === s;
  switch (mime) {
    case "image/png": return b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case "image/jpeg": return b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case "image/gif": return ascii("GIF87a") || ascii("GIF89a");
    case "image/webp": return b.length >= 12 && ascii("RIFF") && b.subarray(8, 12).toString("latin1") === "WEBP";
    case "application/pdf": return ascii("%PDF-");
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": return b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
    case "text/plain":
    case "text/csv": {
      if (b.includes(0)) return false;
      try { new TextDecoder("utf-8", { fatal: true }).decode(b); return true; } catch { return false; }
    }
    default: return false;
  }
}

export async function storeUploads(inputs: UploadInput[]): Promise<{ files: StoredFile[]; cleanup: () => Promise<void> }> {
  if (!Array.isArray(inputs) || inputs.length > MAX_FILES) throw new HttpError(400, "TOO_MANY_FILES", `Можно прикрепить не больше ${MAX_FILES} файлов`);
  const dir = storageDir();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const files: StoredFile[] = [];
  const cleanup = async () => { await Promise.all(files.map(f => unlink(path.join(dir, f.key)).catch(() => undefined))); };
  try {
    for (const input of inputs) {
      const name = String(input.name ?? "").trim();
      if (!name || name.length > 255 || /[\u0000-\u001f\u007f]/.test(name)) throw new HttpError(400, "INVALID_FILE_NAME", "Недопустимое имя файла");
      const mime = String(input.mimeType ?? "").toLowerCase().split(";")[0].trim();
      if (!Object.prototype.hasOwnProperty.call(TYPES, mime)) throw new HttpError(415, "UNSUPPORTED_FILE_TYPE", `Тип файла «${name}» не поддерживается. Разрешены изображения PNG/JPEG/WebP/GIF, PDF, TXT, CSV, DOCX и XLSX`);
      const encoded = String(input.dataBase64 ?? "");
      if (!encoded || encoded.length > Math.ceil(MAX_FILE_BYTES / 3) * 4 + 8 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) throw new HttpError(400, "INVALID_FILE_DATA", "Файл должен быть передан в base64");
      const data = Buffer.from(encoded, "base64");
      if (data.length === 0) throw new HttpError(400, "EMPTY_FILE", `Файл «${name}» пуст`);
      if (data.length > MAX_FILE_BYTES) throw new HttpError(413, "FILE_TOO_LARGE", `Файл «${name}» больше 5 МБ`);
      if (data.toString("base64") !== encoded.replace(/\s/g, "")) throw new HttpError(400, "INVALID_FILE_DATA", "Повреждённые данные файла");
      if (!matchesMagic(mime, data)) throw new HttpError(415, "FILE_TYPE_MISMATCH", `Содержимое файла «${name}» не соответствует типу ${mime}`);
      const key = randomUUID();
      await writeFile(path.join(dir, key), data, { flag: "wx", mode: 0o600 });
      files.push({ key, name, mimeType: mime, sizeBytes: data.length, sha256: createHash("sha256").update(data).digest("hex") });
    }
    return { files, cleanup };
  } catch (e) { await cleanup(); throw e; }
}

export async function readStoredFile(key: string): Promise<Buffer> {
  if (!/^[0-9a-f-]{36}$/.test(key)) throw new HttpError(404, "NOT_FOUND", "Файл не найден");
  try { return await readFile(path.join(storageDir(), key)); }
  catch { throw new HttpError(404, "FILE_CONTENT_MISSING", "Содержимое файла недоступно"); }
}
