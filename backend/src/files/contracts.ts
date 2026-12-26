import { randomUUID } from "node:crypto";
import path from "node:path";

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME_TYPES: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export interface UploadMetadata {
  name: string;
  size: number;
  mimeType: string;
}

export function validateUpload(input: UploadMetadata): { extension: string; objectKey: string } {
  if (!Number.isSafeInteger(input.size) || input.size < 1 || input.size > MAX_UPLOAD_BYTES) {
    throw new Error("upload size exceeds the allowed limit");
  }
  const extension = ALLOWED_MIME_TYPES[input.mimeType.toLowerCase()];
  if (!extension) throw new Error("MIME type is not allowed");
  const originalExtension = path.extname(input.name).slice(1).toLowerCase();
  if (originalExtension && originalExtension !== extension) throw new Error("filename extension does not match MIME type");
  return { extension, objectKey: `uploads/${new Date().toISOString().slice(0, 10)}/${randomUUID()}.${extension}` };
}

export interface ExportEnvelope<T> {
  schemaVersion: 1;
  exportedAt: string;
  data: T;
}

export function createExportEnvelope<T>(data: T): ExportEnvelope<T> {
  return { schemaVersion: 1, exportedAt: new Date().toISOString(), data };
}
