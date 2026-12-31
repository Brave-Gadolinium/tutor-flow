import { describe, expect, it } from "vitest";
import { createExportEnvelope, validateUpload } from "../../backend/src/files/contracts";

describe("file contracts", () => {
  it("accepts only bounded, known upload types", () => {
    expect(validateUpload({ name: "homework.pdf", size: 1024, mimeType: "application/pdf" })).toMatchObject({
      extension: "pdf",
    });
    expect(() => validateUpload({ name: "virus.exe", size: 1024, mimeType: "application/octet-stream" })).toThrow("MIME");
    expect(() => validateUpload({ name: "large.pdf", size: 11_000_000, mimeType: "application/pdf" })).toThrow("size");
  });

  it("creates a versioned export envelope without using user filenames as keys", () => {
    const envelope = createExportEnvelope({ students: [{ id: "s1" }] });

    expect(envelope.schemaVersion).toBe(1);
    expect(envelope.exportedAt).toMatch(/T/);
    expect(envelope.data).toEqual({ students: [{ id: "s1" }] });
  });
});
