import { useEffect, useState } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Dialog, Icon, IconButton, type IconName } from "../../shared/design";
import { formatDateOnly } from "../../shared/lib/date";
import { useGameStudent } from "../../shared/ui/useGameStudent";
import { SHOWCASE } from "../../shared/db/showcaseSeed";
import { RewardToastStack } from "../../features/learning/RewardToast";
import { ReminderProvider } from "../providers/ReminderProvider";
import { useUiStore, type LearningRole } from "../stores/uiStore";

interface StudentNavItem {
  to: string;
  label: string;
  hint: string;
  icon: IconName;
  active: (pathname: string) => boolean;
}

function useStudentNav(): StudentNavItem[] {
  const { profile } = useGameStudent();
  const coursePath = `/student/course/${profile?.currentCourseId ?? SHOWCASE.courseId}`;
  return [
    {
      to: "/student",
      label: "Профиль",
      hint: "успехи и цель",
      icon: "today",
      active: (pathname) => pathname === "/student",
    },
    {
      to: "/lessons",
      label: "Мои уроки",
      hint: "расписание занятий",
      icon: "calendar",
      active: (pathname) => pathname === "/lessons",
    },
    {
      to: coursePath,
      label: "Карта курса",
      hint: "шаги и задания",
      icon: "courses",
      active: (pathname) => pathname.startsWith("/student/course"),
    },
    {
      to: "/student/homework",
      label: "Домашние задания",
      hint: "работа на проверке",
      icon: "homework",
      active: (pathname) => pathname === "/student/homework",
    },
    {
      to: "/student/achievements",
      label: "Достижения",
      hint: "награды и магазин",
      icon: "trophy",
      active: (pathname) => pathname === "/student/achievements",
    },
  ];
}

export function StudentPaperShell() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const role = useUiStore((state) => state.learningRole);
  const setLearningRole = useUiStore((state) => state.setLearningRole);
  const [moreOpen, setMoreOpen] = useState(false);
  const items = useStudentNav();
  const primaryItems = items.slice(0, 4);

  useEffect(() => {
    setMoreOpen(false);
  }, [pathname]);

  function changeRole(next: LearningRole) {
    setLearningRole(next);
    if (next === "teacher") navigate("/students");
  }

  return (
    <div className="tf-app tf-shell tf-student-shell" data-direction="paper" data-testid="student-shell">
      <ReminderProvider />
      <a className="tf-skip-link" href="#tf-main">
        Перейти к содержимому
      </a>
      <aside className="tf-sidebar" aria-label="Навигация ученика">
        <Link to="/student" className="tf-brand">
          <span className="tf-brand__mark" aria-hidden="true">
            TF
          </span>
          <span className="tf-brand__name">
            Tutor Flow
            <small>Кабинет ученика</small>
          </span>
        </Link>
        <div className="tf-workspace-card">
          <p className="tf-workspace-card__kicker">Учебный профиль</p>
          <p className="tf-workspace-card__title">Ученик</p>
          <p className="tf-workspace-card__hint">Демо-режим · без авторизации</p>
        </div>
        <nav className="tf-nav" aria-label="Разделы ученика">
          {items.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              className="tf-nav-item"
              aria-current={item.active(pathname) ? "page" : undefined}
            >
              <Icon name={item.icon} size={19} />
              <span className="tf-nav-item__text">
                <span>{item.label}</span>
                <span className="tf-nav-item__hint">{item.hint}</span>
              </span>
            </Link>
          ))}
        </nav>
        <div className="tf-sidebar__spacer" />
        <div className="tf-sidebar__divider" aria-hidden="true" />
        <nav className="tf-nav" aria-label="Сервис">
          <Link
            to="/settings"
            className="tf-nav-item"
            aria-current={pathname === "/settings" ? "page" : undefined}
          >
            <Icon name="settings" size={19} />
            <span className="tf-nav-item__text">
              <span>Настройки</span>
            </span>
          </Link>
        </nav>
        <div className="tf-workspace-card">
          <p className="tf-workspace-card__hint">
            Учебные данные хранятся в локальной базе этого браузера.
          </p>
        </div>
      </aside>

      <div className="tf-workspace">
        <header className="tf-mobile-bar">
          <Link to="/student" className="tf-brand">
            <span className="tf-brand__mark" aria-hidden="true">
              TF
            </span>
            <span className="tf-brand__name">
              Tutor Flow
              <small>Кабинет ученика</small>
            </span>
          </Link>
          <div className="tf-mobile-bar__right">
            <span className="tf-demo-chip">Демо · ученик</span>
            <Link to="/settings" className="tf-icon-btn" aria-label="Настройки">
              <Icon name="settings" size={20} />
            </Link>
          </div>
        </header>

        <section className="tf-topbar" aria-label="Дата и демо-режим">
          <span className="tf-date">{formatDateOnly(new Date())}</span>
          <label className="tf-role-control">
            <span className="tf-role-control__dot" aria-hidden="true" />
            <select
              className="tf-role-select"
              aria-label="Демо-режим"
              value={role}
              onChange={(event) => changeRole(event.target.value as LearningRole)}
            >
              <option value="student">Ученик · демо</option>
              <option value="teacher">Преподаватель · демо</option>
            </select>
          </label>
        </section>

        <main id="tf-main" className="tf-main tf-student-main" tabIndex={-1}>
          <div className="tf-content">
            <Outlet />
          </div>
        </main>
      </div>

      <nav className="tf-mobile-nav" aria-label="Основные разделы ученика">
        {primaryItems.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            className="tf-mobile-tab"
            aria-current={item.active(pathname) ? "page" : undefined}
          >
            <Icon name={item.icon} size={21} />
            <span>{item.label === "Домашние задания" ? "Задания" : item.label === "Мои уроки" ? "Уроки" : item.label}</span>
          </Link>
        ))}
        <button
          type="button"
          className="tf-mobile-tab"
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen(true)}
        >
          <Icon name="more" size={21} />
          <span>Ещё</span>
        </button>
      </nav>

      <Dialog
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        labelledBy="tf-student-more-title"
        className="tf-more-dialog"
      >
        <div className="tf-dialog__header">
          <div className="tf-dialog__heading">
            <p className="tf-dialog__eyebrow">Навигация</p>
            <h2 id="tf-student-more-title" className="tf-dialog__title">
              Ещё
            </h2>
          </div>
          <IconButton label="Закрыть меню" onClick={() => setMoreOpen(false)}>
            <Icon name="close" size={20} />
          </IconButton>
        </div>
        <div className="tf-dialog__body">
          <nav className="tf-more-list" aria-label="Дополнительные разделы ученика">
            <Link to={items[4].to} className="tf-more-link" onClick={() => setMoreOpen(false)}>
              Достижения
              <Icon name="chevronRight" size={18} />
            </Link>
            <Link to="/settings" className="tf-more-link" onClick={() => setMoreOpen(false)}>
              Настройки
              <Icon name="chevronRight" size={18} />
            </Link>
          </nav>
          <div className="tf-more-role">
            <span className="tf-page-eyebrow">Демо-режим</span>
            <select
              className="tf-input"
              aria-label="Демо-режим"
              value={role}
              onChange={(event) => changeRole(event.target.value as LearningRole)}
            >
              <option value="student">Ученик · демо</option>
              <option value="teacher">Преподаватель · демо</option>
            </select>
            <p className="tf-dialog__note">
              Роль меняет только представление и не является защитой доступа.
            </p>
          </div>
        </div>
      </Dialog>
      <RewardToastStack />
    </div>
  );
}
