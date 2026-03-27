import { useEffect, useMemo } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../../shared/db/appDb";
import { ensureAppData } from "../../shared/db/bootstrap";
import { formatDateOnly, formatDateTime } from "../../shared/lib/date";
import { SidebarLink } from "../../shared/ui/components";
import { ReminderProvider } from "../providers/ReminderProvider";
import { useUiStore } from "../stores/uiStore";
import { LessonFormModal } from "../../features/lessons/LessonFormModal";
import { LessonOccurrenceModal } from "../../features/lessons/LessonOccurrenceModal";
import { StudentFormModal } from "../../features/students/StudentFormModal";
import { defaultSettings } from "../../entities/settings/model";
import {
  getPendingSelfEmploymentBannerState,
  getPendingSelfEmploymentLessons,
} from "../../shared/services/selfEmploymentService";

const pageMeta: Record<string, { title: string; subtitle: string }> = {
  "/": {
    title: "Сегодня и ближайшие занятия",
    subtitle: "Отсюда удобно управлять расписанием, быстрыми действиями и долгами.",
  },
  "/calendar": {
    title: "Календарь уроков",
    subtitle: "Перетаскивайте занятия, открывайте карточки уроков и фильтруйте расписание.",
  },
  "/students": {
    title: "Ученики",
    subtitle: "Ставки, долги, ближайшие уроки и быстрый доступ к карточке каждого ученика.",
  },
  "/analytics": {
    title: "Аналитика дохода",
    subtitle:
      "Графики по оплатам, фильтры по периоду и понимание, кто из учеников приносит основной доход.",
  },
  "/settings": {
    title: "Настройки",
    subtitle: "Напоминания, формат времени и резервные копии локальных данных.",
  },
};

export function AppShell() {
  const location = useLocation();
  const students = useLiveQuery(() => db.students.toArray(), []);
  const overrides = useLiveQuery(() => db.lessonOverrides.toArray(), []);
  const settings = useLiveQuery(() => db.settings.get("app"), []);
  const reminderBanners = useUiStore((state) => state.reminderBanners);
  const dismissReminderBanner = useUiStore((state) => state.dismissReminderBanner);
  const openStudentModal = useUiStore((state) => state.openStudentModal);
  const openLessonModal = useUiStore((state) => state.openLessonModal);
  const openOccurrenceModal = useUiStore((state) => state.openOccurrenceModal);

  useEffect(() => {
    void ensureAppData();
  }, []);

  const resolvedSettings = settings ?? defaultSettings;
  const pendingSelfEmploymentLessons = useMemo(
    () => getPendingSelfEmploymentLessons(overrides ?? [], students ?? []),
    [overrides, students],
  );
  const pendingSelfEmploymentBannerState = useMemo(
    () => getPendingSelfEmploymentBannerState(overrides ?? [], students ?? []),
    [overrides, students],
  );

  const meta = pageMeta[location.pathname] ?? {
    title: "Карточка ученика",
    subtitle: "История уроков, долг и персональная ставка.",
  };

  const shouldRenderBannerStack =
    pendingSelfEmploymentLessons.length > 0 || reminderBanners.length > 0;

  return (
    <div className="page-shell">
      <ReminderProvider />
      <div className="page-grid">
        <aside className="sidebar">
          <div className="brand-mark">TF</div>
          <h1 className="brand-title">Tutor Flow</h1>
          <p className="brand-copy">
            Личный центр управления занятиями, учениками и оплатами.
          </p>
          <nav className="nav-list">
            <SidebarLink
              to="/"
              label="Сегодня"
              hint="фокус"
              isActive={location.pathname === "/"}
            />
            <SidebarLink
              to="/calendar"
              label="Календарь"
              hint="расписание"
              isActive={location.pathname === "/calendar"}
            />
            <SidebarLink
              to="/students"
              label="Ученики"
              hint={`${students?.length ?? 0} записей`}
              isActive={location.pathname.startsWith("/students")}
            />
            <SidebarLink
              to="/analytics"
              label="Аналитика"
              hint="доходы"
              isActive={location.pathname === "/analytics"}
            />
            <SidebarLink
              to="/settings"
              label="Настройки"
              hint="резервные копии"
              isActive={location.pathname === "/settings"}
            />
          </nav>
        </aside>

        <main className="main-panel">
          <section className="topbar">
            <div>
              <p className="tag">{formatDateOnly(new Date())}</p>
              <h2 className="headline">{meta.title}</h2>
              <p className="subtle">{meta.subtitle}</p>
            </div>
            <div className="button-row">
              <button type="button" className="ghost-button" onClick={() => openStudentModal()}>
                Новый ученик
              </button>
              <button
                type="button"
                className="button"
                onClick={() => openLessonModal({ defaultKind: "one-off" })}
              >
                Новый урок
              </button>
            </div>
          </section>

          {shouldRenderBannerStack ? (
            <section className="banner-stack">
              {pendingSelfEmploymentLessons.length ? (
                <div className="banner banner-warning">
                  <div style={{ flex: 1 }}>
                    <strong>Не все проведенные уроки внесены в Самозанятость</strong>
                    <div className="section-copy">
                      Отметьте их галочкой в карточке урока.
                    </div>
                    <div className="banner-link-list">
                      {pendingSelfEmploymentBannerState.visibleLessons.map(({ lesson, participantNames }) => (
                        <button
                          type="button"
                          key={lesson.id}
                          className="banner-link"
                          onClick={() => openOccurrenceModal(lesson)}
                        >
                          <strong>{lesson.title}</strong>
                          <span>
                            {formatDateTime(lesson.startsAt, resolvedSettings.timeFormat)}
                            {participantNames.length ? ` · ${participantNames.join(", ")}` : ""}
                          </span>
                        </button>
                      ))}
                    </div>
                    {pendingSelfEmploymentBannerState.hiddenCount ? (
                      <div className="section-copy">
                        И еще {pendingSelfEmploymentBannerState.hiddenCount}
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {reminderBanners.map((banner) => (
                <div className="banner" key={banner.id}>
                  <div>
                    <strong>{banner.title}</strong>
                    <div className="section-copy">{banner.description}</div>
                  </div>
                  <button
                    type="button"
                    className="ghost-button"
                    onClick={() => dismissReminderBanner(banner.id)}
                  >
                    Скрыть
                  </button>
                </div>
              ))}
            </section>
          ) : null}

          <Outlet />
        </main>
      </div>

      <StudentFormModal />
      <LessonFormModal />
      <LessonOccurrenceModal />
    </div>
  );
}
