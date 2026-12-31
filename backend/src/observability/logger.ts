export interface StructuredLogEntry {
  level: "info" | "warn" | "error";
  event: string;
  requestId?: string;
  [key: string]: unknown;
}

export function formatStructuredLog(entry: StructuredLogEntry): string {
  return JSON.stringify({ timestamp: new Date().toISOString(), ...entry });
}

export function logStructured(entry: StructuredLogEntry): void {
  console.log(formatStructuredLog(entry));
}
