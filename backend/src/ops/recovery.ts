export function assertRestoreConfirmed(env: Record<string, string | undefined>): void {
  if (env.CONFIRM_RESTORE !== "YES") {
    throw new Error("CONFIRM_RESTORE=YES is required before restoring a database");
  }
}
