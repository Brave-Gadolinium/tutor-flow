import type { IconName } from "../../shared/design";

export interface TeacherNavItem {
  to: string;
  label: string;
  hint: string;
  icon: IconName;
  isActive: (pathname: string) => boolean;
}

export const teacherNavItems: TeacherNavItem[] = [
  {
    to: "/",
    label: "Сегодня",
    hint: "фокус дня",
    icon: "today",
    isActive: (pathname) => pathname === "/",
  },
  {
    to: "/calendar",
    label: "Расписание",
    hint: "уроки и серии",
    icon: "calendar",
    isActive: (pathname) => pathname === "/calendar",
  },
  {
    to: "/students",
    label: "Ученики",
    hint: "карточки и оплаты",
    icon: "students",
    isActive: (pathname) => pathname === "/students" || pathname.startsWith("/students/"),
  },
  {
    to: "/teacher/courses",
    label: "Курсы",
    hint: "карты и боссы",
    icon: "courses",
    isActive: (pathname) => pathname.startsWith("/teacher/courses"),
  },
  {
    to: "/analytics",
    label: "Доходы",
    hint: "аналитика",
    icon: "analytics",
    isActive: (pathname) => pathname === "/analytics",
  },
];

export const settingsNavItem: TeacherNavItem = {
  to: "/settings",
  label: "Настройки",
  hint: "напоминания и копии",
  icon: "settings",
  isActive: (pathname) => pathname === "/settings",
};

/** На телефоне и планшете четыре основных раздела и кнопка «Ещё». */
export const mobilePrimaryPaths = ["/", "/calendar", "/students", "/teacher/courses"] as const;

export function getTeacherNavHint(item: TeacherNavItem, studentCount: number): string {
  if (item.to === "/students") {
    return `${studentCount} ${pluralizeStudents(studentCount)}`;
  }
  return item.hint;
}

function pluralizeStudents(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return "ученик";
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "ученика";
  return "учеников";
}
