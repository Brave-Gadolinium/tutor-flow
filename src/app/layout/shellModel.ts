import type { LearningRole } from "../stores/uiStore";

export type ShellKind = "teacher" | "student";

export function resolveShellKind(pathname: string, role: LearningRole): ShellKind {
  if (role === "student" && (pathname === "/lessons" || pathname === "/student" || pathname.startsWith("/student/"))) {
    return "student";
  }
  return "teacher";
}
