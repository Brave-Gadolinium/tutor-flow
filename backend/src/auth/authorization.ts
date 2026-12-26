export type Role = "teacher" | "student" | "admin";

export interface AuthUser {
  id: string;
  role: Role;
}

export class AuthorizationError extends Error {
  readonly code = "FORBIDDEN";

  constructor(message = "You do not have permission to perform this action") {
    super(message);
  }
}

export function requireRole(user: AuthUser, ...roles: Role[]): void {
  if (!roles.includes(user.role)) throw new AuthorizationError();
}
