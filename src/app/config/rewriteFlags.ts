interface RewriteEnv {
  VITE_REWRITE_STUDENT_FORM?: string;
  VITE_REWRITE_SHELL?: string;
}

/** Точечный флаг пилота F01: без него работает прежний StudentFormModal. */
export function isRewriteStudentFormEnabled(env?: RewriteEnv): boolean {
  const flag =
    env === undefined
      ? import.meta.env.VITE_REWRITE_STUDENT_FORM
      : env.VITE_REWRITE_STUDENT_FORM;
  return flag === "1";
}

/**
 * Флаг T04: новая оболочка преподавателя в стиле A и примитивы интерфейса.
 * Не влияет на ученическую игровую оболочку и на права доступа.
 */
export function isRewriteShellEnabled(env?: RewriteEnv): boolean {
  const flag =
    env === undefined ? import.meta.env.VITE_REWRITE_SHELL : env.VITE_REWRITE_SHELL;
  return flag === "1";
}
