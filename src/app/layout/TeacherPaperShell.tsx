import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { Button, Dialog, Icon, IconButton } from "../../shared/design";
import { formatDateOnly } from "../../shared/lib/date";
import type { LearningRole } from "../stores/uiStore";
import {
  getTeacherNavHint,
  mobilePrimaryPaths,
  settingsNavItem,
  teacherNavItems,
} from "./teacherNav";

export interface ShellPageMeta {
  title: string;
  subtitle: string;
}

export interface TeacherPaperShellProps {
  meta: ShellPageMeta;
  section: string;
  role: LearningRole;
  onRoleChange: (role: LearningRole) => void;
  studentCount: number;
  onNewStudent: () => void;
  onNewLesson: () => void;
  /** На карточке ученика контекстные действия уже в hero — не дублируем их в шапке. */
  hidePageActions?: boolean;
  banners?: ReactNode;
  children: ReactNode;
}

function Brand() {
  return (
    <Link to="/" className="tf-brand">
      <span className="tf-brand__mark" aria-hidden="true">
        TF
      </span>
      <span className="tf-brand__name">
        Tutor Flow
        <small>Кабинет преподавателя</small>
      </span>
    </Link>
  );
}

function RoleSelect({
  role,
  onRoleChange,
}: {
  role: LearningRole;
  onRoleChange: (role: LearningRole) => void;
}) {
  return (
    <select
      className="tf-role-select"
      aria-label="Демо-режим"
      value={role}
      onChange={(event) => onRoleChange(event.target.value as LearningRole)}
    >
      <option value="teacher">Преподаватель · демо</option>
      <option value="student">Ученик · демо</option>
    </select>
  );
}

export function TeacherPaperShell({
  meta,
  section,
  role,
  onRoleChange,
  studentCount,
  onNewStudent,
  onNewLesson,
  hidePageActions = false,
  banners,
  children,
}: TeacherPaperShellProps) {
  const { pathname } = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);
  const settingsActive = settingsNavItem.isActive(pathname);
  const mobileItems = teacherNavItems.filter((item) =>
    (mobilePrimaryPaths as readonly string[]).includes(item.to),
  );

  useEffect(() => {
    setMoreOpen(false);
  }, [pathname]);

  return (
    <div className="tf-app tf-shell" data-direction="paper" data-testid="teacher-shell">
      <a className="tf-skip-link" href="#tf-main">
        Перейти к содержимому
      </a>

      <aside className="tf-sidebar" aria-label="Навигация преподавателя">
        <Brand />
        <div className="tf-workspace-card">
          <p className="tf-workspace-card__kicker">Рабочее пространство</p>
          <p className="tf-workspace-card__title">Преподаватель</p>
          <p className="tf-workspace-card__hint">Демо-режим · без авторизации</p>
        </div>
        <nav className="tf-nav" aria-label="Разделы">
          {teacherNavItems.map((item) => {
            const active = item.isActive(pathname);
            return (
              <Link
                key={item.to}
                to={item.to}
                className="tf-nav-item"
                aria-current={active ? "page" : undefined}
              >
                <Icon name={item.icon} size={19} />
                <span className="tf-nav-item__text">
                  <span>{item.label}</span>
                  <span className="tf-nav-item__hint">
                    {getTeacherNavHint(item, studentCount)}
                  </span>
                </span>
              </Link>
            );
          })}
        </nav>
        <div className="tf-sidebar__spacer" />
        <div className="tf-sidebar__divider" aria-hidden="true" />
        <nav className="tf-nav" aria-label="Сервис">
          <Link
            to={settingsNavItem.to}
            className="tf-nav-item"
            aria-current={settingsActive ? "page" : undefined}
          >
            <Icon name={settingsNavItem.icon} size={19} />
            <span className="tf-nav-item__text">
              <span>{settingsNavItem.label}</span>
            </span>
          </Link>
        </nav>
        <div className="tf-workspace-card">
          <p className="tf-workspace-card__hint">
            Данные хранятся в локальной базе этого браузера.
          </p>
        </div>
      </aside>

      <div className="tf-workspace">
        <header className="tf-mobile-bar">
          <Brand />
          <div className="tf-mobile-bar__right">
            <span className="tf-demo-chip">Демо · преподаватель</span>
            <Link
              to="/settings"
              className="tf-icon-btn"
              aria-label="Настройки"
              aria-current={settingsActive ? "page" : undefined}
            >
              <Icon name="settings" size={20} />
            </Link>
          </div>
        </header>

        <section className="tf-topbar" aria-label="Дата и демо-режим">
          <span className="tf-date">{formatDateOnly(new Date())}</span>
          <label className="tf-role-control">
            <span className="tf-role-control__dot" aria-hidden="true" />
            <RoleSelect role={role} onRoleChange={onRoleChange} />
          </label>
        </section>

        <main id="tf-main" className="tf-main" tabIndex={-1}>
          <header className="tf-page-head">
            <div>
              <p className="tf-page-eyebrow">{section}</p>
              <h1 className="tf-page-title">{meta.title}</h1>
              <p className="tf-page-subtitle">{meta.subtitle}</p>
            </div>
            {hidePageActions ? null : (
              <div className="tf-page-actions">
                <Button variant="secondary" onClick={onNewStudent}>
                  <Icon name="userPlus" size={18} />
                  Новый ученик
                </Button>
                <Button variant="primary" onClick={onNewLesson}>
                  <Icon name="plus" size={18} />
                  Новый урок
                </Button>
              </div>
            )}
          </header>
          {banners}
          <div className="tf-content">{children}</div>
        </main>
      </div>

      <nav className="tf-mobile-nav" aria-label="Основные разделы">
        {mobileItems.map((item) => {
          const active = item.isActive(pathname);
          return (
            <Link
              key={item.to}
              to={item.to}
              className="tf-mobile-tab"
              aria-current={active ? "page" : undefined}
            >
              <Icon name={item.icon} size={21} />
              <span>{item.label}</span>
            </Link>
          );
        })}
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
        labelledBy="tf-more-title"
        className="tf-more-dialog"
      >
        <div className="tf-dialog__header">
          <div className="tf-dialog__heading">
            <p className="tf-dialog__eyebrow">Навигация</p>
            <h2 id="tf-more-title" className="tf-dialog__title">
              Ещё
            </h2>
          </div>
          <IconButton label="Закрыть меню" onClick={() => setMoreOpen(false)}>
            <Icon name="close" size={20} />
          </IconButton>
        </div>
        <div className="tf-dialog__body">
          <nav className="tf-more-list" aria-label="Дополнительные разделы">
            <Link to="/analytics" className="tf-more-link" onClick={() => setMoreOpen(false)}>
              Аналитика дохода
              <Icon name="chevronRight" size={18} />
            </Link>
            <Link to="/settings" className="tf-more-link" onClick={() => setMoreOpen(false)}>
              Настройки
              <Icon name="chevronRight" size={18} />
            </Link>
          </nav>
          <div className="tf-more-role">
            <span className="tf-field__label">Демо-режим</span>
            <RoleSelect role={role} onRoleChange={onRoleChange} />
            <p className="tf-field__hint">
              Меняет только представление в этом браузере и не является защитой доступа.
            </p>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
