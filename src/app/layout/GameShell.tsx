import { Link, Outlet, useLocation } from "react-router-dom";
import { GameIcon } from "../../shared/ui/GameIcon";
import { RewardToastStack } from "../../features/learning/RewardToast";
import { useGameStudent } from "../../shared/ui/useGameStudent";
import { SHOWCASE } from "../../shared/db/showcaseSeed";
import { useUiStore } from "../stores/uiStore";
import { ReminderProvider } from "../providers/ReminderProvider";

type Variant = "profile" | "course" | "homework" | "character" | "lessons";

interface NavItem {
  to: string;
  label: string;
  icon: string;
  activeOn?: "exact" | "prefix";
}

function variantFor(pathname: string): Variant {
  if (pathname === "/lessons" || pathname.startsWith("/teacher/lessons")) return "lessons";
  if (pathname.startsWith("/student/course")) return "course";
  if (pathname.startsWith("/student/homework")) return "homework";
  if (pathname.startsWith("/student/achievements")) return "character";
  return "profile";
}

function isActive(pathname: string, item: NavItem): boolean {
  if (item.to === "/student" || item.to === "/lessons" || item.to === "/settings") {
    return pathname === item.to || (item.to === "/student" && pathname === "/student/");
  }
  if (item.to === "#") return false;
  if (item.activeOn === "prefix" || item.to === "/student/course") {
    return pathname === item.to || pathname.startsWith(`${item.to}/`);
  }
  return pathname === item.to;
}

function getNav(isStudentMode: boolean, coursePath: string): NavItem[] {
  if (isStudentMode) {
    return [
      { to: "/student", label: "Главная", icon: "home" },
      { to: "/lessons", label: "Мои уроки", icon: "cap" },
      { to: coursePath, label: "Карта курса", icon: "map", activeOn: "prefix" },
      { to: "/student/homework", label: "Домашние задания", icon: "clipboard" },
      { to: "/student/achievements", label: "Достижения", icon: "trophy" },
    ];
  }
  return [
    { to: "/lessons", label: "Расписание", icon: "calendar" },
    { to: "/students", label: "Ученики", icon: "users" },
    { to: "/analytics", label: "Аналитика", icon: "chart" },
    { to: "/teacher/courses", label: "Курсы", icon: "book" },
    { to: "/settings", label: "Настройки", icon: "settings" },
  ];
}

export function GameShell() {
  const location = useLocation();
  const variant = variantFor(location.pathname);
  const { profile } = useGameStudent();
  const learningRole = useUiStore((state) => state.learningRole);
  const isStudentMode = learningRole === "student";
  const coursePath = `/student/course/${profile?.currentCourseId ?? SHOWCASE.courseId}`;
  const nav = getNav(isStudentMode, coursePath);

  return (
    <div className={`game-shell game-${variant}${isStudentMode ? " game-student" : ""}`} data-variant={variant}>
      <ReminderProvider />
      {variant === "character" ? <div className="character-stars" aria-hidden="true" /> : null}
      <aside className="game-side">
        {isStudentMode ? (
          <Link className="game-brand" to="/student">
            <span>Tutor </span>
            <strong>Flow</strong>
          </Link>
        ) : variant === "profile" ? (
          <Link className="game-brand" to="/student">
            <span>Tutor </span>
            <strong>Flow</strong>
          </Link>
        ) : null}
        {!isStudentMode && variant === "lessons" ? (
          <div className="game-brand game-brand--lessons">
            <span>Tutor </span>
            <strong>Flow</strong>
          </div>
        ) : null}
        {!isStudentMode && variant === "course" ? (
          <div className="game-side__spacer" aria-hidden="true" />
        ) : null}
        <nav className="game-nav" aria-label="Навигация Tutor Flow">
          {nav.map((item) => {
            const active = isActive(location.pathname, item);
            return (
              <Link
                key={item.label}
                to={item.to}
                className={`game-nav__item game-nav__item--${variant}${active ? " active" : ""}`}
                aria-current={active ? "page" : undefined}
              >
                <GameIcon name={item.icon} size={variant === "homework" ? 23 : 22} />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
        {!isStudentMode && variant === "course" ? (
          <Link to="/settings" className="game-nav__item game-nav__item--course game-side__settings">
            <GameIcon name="settings" size={22} />
            <span>Настройки</span>
          </Link>
        ) : null}
        {!isStudentMode && variant === "profile" ? (
          <>
            <img className="game-side__planet" src="/game/profile-planet.png" alt="" aria-hidden="true" />
            <Link to="/settings" className="game-side__role" title="Настройки и выбор роли">
              <GameIcon name="settings" size={15} />
              Настройки
            </Link>
          </>
        ) : null}
        {!isStudentMode && variant === "homework" ? (
          <Link to="/settings" className="game-side__role game-side__role--homework" title="Настройки">
            <GameIcon name="settings" size={15} />
          </Link>
        ) : null}
      </aside>
      <main className="game-main">
        <Outlet />
      </main>
      <RewardToastStack />
    </div>
  );
}

export const StudentShell = GameShell;
