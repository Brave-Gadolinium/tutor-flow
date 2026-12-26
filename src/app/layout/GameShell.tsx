import { Link, Outlet, useLocation } from "react-router-dom";
import { GameIcon } from "../../shared/ui/GameIcon";
import { RewardToastStack } from "../../features/learning/RewardToast";
import { useGameStudent } from "../../shared/ui/useGameStudent";
import { SHOWCASE } from "../../shared/db/showcaseSeed";

type Variant = "profile" | "course" | "homework" | "character" | "lessons";

interface NavItem {
  to: string;
  label: string;
  icon: string;
  activeOn?: "exact" | "prefix";
  extraMatch?: string;
}

const avatarSrc = "/game/hero-boy.png";

function variantFor(pathname: string): Variant {
  if (pathname === "/lessons" || pathname.startsWith("/teacher/lessons")) return "lessons";
  if (pathname.startsWith("/student/course")) return "course";
  if (pathname.startsWith("/student/homework")) return "homework";
  if (pathname.startsWith("/student/achievements")) return "character";
  return "profile";
}

function isActive(pathname: string, item: NavItem): boolean {
  if (item.extraMatch && pathname.startsWith(item.extraMatch)) return true;
  if (item.to === "/student" || item.to === "/lessons" || item.to === "/settings") {
    return pathname === item.to || (item.to === "/student" && pathname === "/student/");
  }
  if (item.to === "#") return false;
  if (item.activeOn === "prefix" || item.to === "/student/course") {
    return pathname === item.to || pathname.startsWith(`${item.to}/`);
  }
  return pathname === item.to;
}

function getNav(variant: Variant): NavItem[] {
  if (variant === "profile") {
    return [
      { to: "/student", label: "Профиль ученика", icon: "home" },
      { to: "/lessons", label: "Мои уроки", icon: "cap" },
      { to: "/student/homework", label: "Домашние задания", icon: "clipboard" },
      { to: "/student/course", label: "Прогресс", icon: "chart", activeOn: "prefix" },
      { to: "/student/achievements", label: "Достижения", icon: "trophy" },
      { to: "/student/course", label: "Материалы", icon: "book", extraMatch: "/student/materials" },
      { to: "/lessons", label: "Расписание", icon: "calendar" },
    ];
  }
  if (variant === "course") {
    return [
      { to: "/student", label: "Главная", icon: "home" },
      { to: "/student/course", label: "Карта курса", icon: "map", activeOn: "prefix" },
      { to: "/lessons", label: "Занятия", icon: "cap" },
      { to: "/student", label: "Прогресс", icon: "chart" },
      { to: "/student/achievements", label: "Достижения", icon: "trophy" },
      { to: "/student/achievements", label: "Награды", icon: "bag" },
      { to: "/lessons", label: "Расписание", icon: "calendar" },
    ];
  }
  if (variant === "homework") {
    return [
      { to: "/student", label: "Главная", icon: "home" },
      { to: "/student/homework", label: "Домашние задания", icon: "task" },
      { to: "/lessons", label: "Занятия", icon: "cap" },
      { to: "/student/course", label: "Прогресс", icon: "chart" },
      { to: "/student/achievements", label: "Достижения", icon: "trophy" },
      { to: "/student/course", label: "Мой путь", icon: "bag" },
    ];
  }
  return [
    { to: "/lessons", label: "Уроки", icon: "calendar" },
    { to: "/students", label: "Ученики", icon: "users" },
    { to: "/student/homework", label: "Задания", icon: "clipboard" },
    { to: "/analytics", label: "Прогресс", icon: "chart" },
    { to: "/teacher/courses", label: "Материалы", icon: "book" },
    { to: "/settings", label: "Настройки", icon: "settings" },
  ];
}

function CharacterTopBar({ pathname }: { pathname: string }) {
  const { profile } = useGameStudent();
  const coursePath = `/student/course/${profile?.currentCourseId ?? SHOWCASE.courseId}`;
  const nav = [
    { to: "/student", label: "Главная", icon: "home" },
    { to: "/lessons", label: "Занятия", icon: "book" },
    { to: coursePath, label: "Прогресс", icon: "chart" },
    { to: "/student/achievements", label: "Мой персонаж", icon: "trophy" },
  ];
  return (
    <header className="char-topbar">
      <nav className="char-topnav" aria-label="Навигация персонажа">
        {nav.map((item) => {
          const active = item.to === "/student/achievements" ? pathname.startsWith("/student/achievements") : pathname === item.to || (item.label === "Прогресс" && pathname.startsWith("/student/course/"));
          return (
            <Link key={item.label} to={item.to} aria-label={item.label} title={item.label} className={`char-topnav__link${active ? " active" : ""}`}>
              <GameIcon name={item.icon} size={20} />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
      <div className="char-topbar__right">
        <Link to="/student/achievements" className="char-wallet" aria-label={`Баланс монет: ${(profile?.coinsBalance ?? 0).toLocaleString("ru-RU")}`}>
          <span className="coin-orb" aria-hidden="true">★</span>
          <strong>{(profile?.coinsBalance ?? 0).toLocaleString("ru-RU")}</strong>
          <span className="char-wallet__plus"><GameIcon name="plus" size={16} /></span>
        </Link>
        <Link to="/student" className="char-avatar" aria-label="Профиль ученика">
          <img src={avatarSrc} alt="" />
        </Link>
        <GameIcon name="chevronDown" size={16} className="char-topbar__chevron" />
      </div>
    </header>
  );
}

export function GameShell() {
  const location = useLocation();
  const variant = variantFor(location.pathname);
  const { profile } = useGameStudent();
  const nav = getNav(variant);

  if (variant === "character") {
    return (
      <div className="game-shell game-character" data-variant={variant}>
        <div className="character-stars" aria-hidden="true" />
        <CharacterTopBar pathname={location.pathname} />
        <main className="game-main">
          <Outlet />
        </main>
        <RewardToastStack />
      </div>
    );
  }

  return (
    <div className={`game-shell game-${variant}`} data-variant={variant}>
      <aside className="game-side">
        {variant === "profile" ? (
          <Link className="game-brand" to="/student">
            <span>Tutor </span>
            <strong>Flow</strong>
          </Link>
        ) : null}
        {variant === "lessons" ? (
          <div className="game-brand game-brand--lessons">
            <span>Tutor </span>
            <strong>Flow</strong>
          </div>
        ) : null}
        {variant === "course" ? (
          <div className="game-side__spacer" aria-hidden="true" />
        ) : null}
        <nav className="game-nav" aria-label="Навигация Tutor Flow">
          {nav.map((item) => {
            const active = isActive(location.pathname, item);
            const target =
              item.to === "/student/course"
                ? `/student/course/${profile?.currentCourseId ?? SHOWCASE.courseId}`
                : item.to;
            return (
              <Link
                key={`${item.label}-${item.to}`}
                to={target}
                className={`game-nav__item game-nav__item--${variant}${active ? " active" : ""}`}
                aria-current={active ? "page" : undefined}
              >
                <GameIcon name={item.icon} size={variant === "homework" ? 23 : 22} />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
        {variant === "course" ? (
          <Link to="/settings" className="game-nav__item game-nav__item--course game-side__settings">
            <GameIcon name="settings" size={22} />
            <span>Настройки</span>
          </Link>
        ) : null}
        {variant === "profile" ? (
          <>
            <img className="game-side__planet" src="/game/profile-planet.png" alt="" aria-hidden="true" />
            <Link to="/settings" className="game-side__role" title="Настройки и выбор роли">
              <GameIcon name="settings" size={15} />
              Настройки
            </Link>
          </>
        ) : null}
        {variant === "homework" ? (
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
