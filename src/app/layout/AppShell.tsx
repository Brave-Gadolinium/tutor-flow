import { lazy, Suspense, useEffect, useMemo } from "react";
import { Link, Navigate, Outlet, useLocation } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../../shared/db/appDb";
import { ensureAppData } from "../../shared/db/bootstrap";
import { ensureShowcaseSeed } from "../../shared/db/showcaseSeed";
import { GameShell, StudentShell } from "./GameShell";
import { resolveShellKind } from "./shellModel";
import { formatDateOnly, formatDateTime } from "../../shared/lib/date";
import { formatStudentCount } from "../../shared/lib/gameFormat";
import { SidebarLink } from "../../shared/ui/components";
import { ReminderProvider } from "../providers/ReminderProvider";
import { useUiStore } from "../stores/uiStore";
import { isRewriteShellEnabled, isRewriteStudentFormEnabled } from "../config/rewriteFlags";
import { TeacherPaperShell } from "./TeacherPaperShell";
import { StudentPaperShell } from "./StudentPaperShell";
import { RewardToastStack } from "../../features/learning/RewardToast";
import { defaultSettings } from "../../entities/settings/model";
import {
  getPendingSelfEmploymentBannerState,
  getPendingSelfEmploymentLessons,
} from "../../shared/services/selfEmploymentService";

const LessonFormModal = lazy(() =>
  import("../../features/lessons/LessonFormModal").then((module) => ({
    default: module.LessonFormModal,
  })),
);
const LessonOccurrenceModal = lazy(() =>
  import("../../features/lessons/LessonOccurrenceModal").then((module) => ({
    default: module.LessonOccurrenceModal,
  })),
);
const StudentFormModal = lazy(() =>
  import("../../features/students/StudentFormModal").then((module) => ({
    default: module.StudentFormModal,
  })),
);
const RewriteStudentFormDialog = lazy(() =>
  import("../../modules/students/ui/StudentFormDialog").then((module) => ({
    default: module.StudentFormDialog,
  })),
);
const rewriteStudentFormEnabled = isRewriteStudentFormEnabled();
const rewriteShellEnabled = isRewriteShellEnabled();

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
  "/student": {
    title: "Мой профиль",
    subtitle: "Персонаж, ближайший урок, следующий узел карты и активные задания.",
  },
  "/student/homework": {
    title: "Домашние задания",
    subtitle: "Что задано, сроки, статус проверки и обратная связь преподавателя.",
  },
  "/student/achievements": {
    title: "Достижения и персонаж",
    subtitle: "Открытые достижения и косметические предметы, купленные за монеты.",
  },
  "/teacher/courses": {
    title: "Курсы и карты",
    subtitle: "Учебные маршруты, узлы, награды и условия контрольных.",
  },
};

function resolvePageMeta(pathname: string): { title: string; subtitle: string } {
  if (pageMeta[pathname]) return pageMeta[pathname];
  if (pathname.startsWith("/teacher/courses/")) {
    return {
      title: "Редактор курса",
      subtitle: "Узлы карты, предварительные условия, уровни наград и условия боссов.",
    };
  }
  if (pathname.startsWith("/teacher/students/") && pathname.endsWith("/learning")) {
    return {
      title: "Учебный профиль ученика",
      subtitle: "Игровой прогресс, история наград, задания и журнал корректировок.",
    };
  }
  if (pathname.startsWith("/student/course/")) {
    return {
      title: "Карта курса",
      subtitle: "Текущий узел, доступные шаги и контрольные-боссы.",
    };
  }
  return {
    title: "Карточка ученика",
    subtitle: "История уроков, долг и персональная ставка.",
  };
}


function resolvePageSection(pathname: string): string {
  if (pathname === "/") return "Рабочий стол";
  if (pathname === "/calendar" || pathname === "/lessons") return "Расписание";
  if (pathname === "/teacher/courses" || pathname.startsWith("/teacher/courses/")) return "Обучение";
  if (pathname === "/analytics") return "Доходы";
  if (pathname === "/settings") return "Сервис";
  if (pathname.startsWith("/students") || pathname.startsWith("/teacher/students/")) return "Ученики";
  if (pathname.startsWith("/student")) return "Обучение";
  return "Tutor Flow";
}

export function AppShell() {
  const location = useLocation();
  const students = useLiveQuery(() => db.students.toArray(), []);
  const overrides = useLiveQuery(() => db.lessonOverrides.toArray(), []);
  const settings = useLiveQuery(() => db.settings.get("app"), []);
  const learningRole = useUiStore((state) => state.learningRole);
  const demoStudentId = useUiStore((state) => state.demoStudentId);
  const demoProfile = useLiveQuery(
    async () =>
      demoStudentId
        ? await db.studentProfiles.where("studentId").equals(demoStudentId).first()
        : undefined,
    [demoStudentId],
  );
  const reminderBanners = useUiStore((state) => state.reminderBanners);
  const dismissReminderBanner = useUiStore((state) => state.dismissReminderBanner);
  const openStudentModal = useUiStore((state) => state.openStudentModal);
  const openLessonModal = useUiStore((state) => state.openLessonModal);
  const openOccurrenceModal = useUiStore((state) => state.openOccurrenceModal);
  const setLearningRole = useUiStore((state) => state.setLearningRole);

  useEffect(() => {
    // В новой базе showcase создаётся после стартового bootstrap, поэтому
    // повторяем идемпотентный bootstrap: backfill оплат должен увидеть seed,
    // иначе первый экран показывал бы «Оплачено 0» при уже оплаченных уроках.
    void ensureAppData()
      .then(() => ensureShowcaseSeed())
      .then(() => ensureAppData());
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

  const shellKind = resolveShellKind(location.pathname, learningRole);
  if (shellKind === "student") {
    if (rewriteShellEnabled && location.pathname === "/student") {
      return <StudentPaperShell />;
    }
    return <StudentShell />;
  }

  // Новый бумажный профиль F13 доступен и при демо-роли преподавателя:
  // страница сама содержит переключатель демо-ученика, но не права доступа.
  if (rewriteShellEnabled && location.pathname === "/student") {
    return <StudentPaperShell />;
  }

  // `/lessons` преподавателя пока использует игровую тёмную оболочку: её
  // контраст и сетка рассчитаны на неё. В бумажную оболочку маршрут попадёт
  // вместе с переносом страницы уроков, отдельным модулем и проверками.
  if (rewriteShellEnabled && location.pathname === "/lessons") {
    return <GameShell />;
  }

  // Ученический демо-режим не должен открывать кабинет преподавателя.
  // Это ограничение интерфейса, а не средство аутентификации.
  if (learningRole === "student" && location.pathname !== "/settings") {
    return <Navigate to="/student" replace />;
  }

  const meta = resolvePageMeta(location.pathname);
  const isStudentMode = learningRole === "student";

  const shouldRenderBannerStack =
    (!isStudentMode && pendingSelfEmploymentLessons.length > 0) || reminderBanners.length > 0;

  const bannerStack = shouldRenderBannerStack ? (
    <section className="banner-stack">
              {!isStudentMode && pendingSelfEmploymentLessons.length ? (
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
  ) : null;

  if (rewriteShellEnabled && !isStudentMode) {
    return (
      <>
        <TeacherPaperShell
          meta={meta}
          section={resolvePageSection(location.pathname)}
          role={learningRole}
          onRoleChange={setLearningRole}
          studentCount={students?.length ?? 0}
          onNewStudent={() => openStudentModal()}
          onNewLesson={() => openLessonModal({ defaultKind: "one-off" })}
          hidePageActions={location.pathname.startsWith("/students/")}
          banners={bannerStack}
        >
          <Outlet />
        </TeacherPaperShell>
        <ReminderProvider />
        <Suspense fallback={null}>
          {rewriteStudentFormEnabled ? <RewriteStudentFormDialog /> : <StudentFormModal />}
          <LessonFormModal />
          <LessonOccurrenceModal />
        </Suspense>
        <RewardToastStack />
      </>
    );
  }

  return (
    <div className="page-shell" data-shell="teacher">
      <ReminderProvider />
      <div className="page-grid">
        <aside className="sidebar">
          <div className="brand-mark">TF</div>
          <h1 className="brand-title">Tutor Flow</h1>
          <p className="brand-copy">
            {isStudentMode
              ? "Учебный режим: карта курса, задания и награды."
              : "Личный центр управления занятиями, учениками и оплатами."}
          </p>
          <nav className="nav-list">
            {isStudentMode ? (
              <>
                <SidebarLink
                  to="/student"
                  label="Мой профиль"
                  hint="персонаж"
                  isActive={location.pathname === "/student"}
                />
                {demoProfile?.currentCourseId ? (
                  <SidebarLink
                    to={`/student/course/${demoProfile.currentCourseId}`}
                    label="Карта курса"
                    hint="маршрут"
                    isActive={location.pathname.startsWith("/student/course/")}
                  />
                ) : null}
                <SidebarLink
                  to="/student/homework"
                  label="Домашние задания"
                  hint="сдать работу"
                  isActive={location.pathname === "/student/homework"}
                />
                <SidebarLink
                  to="/student/achievements"
                  label="Достижения"
                  hint="достижения и магазин"
                  isActive={location.pathname === "/student/achievements"}
                />
              </>
            ) : (
              <>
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
                  hint={formatStudentCount(students?.length ?? 0)}
                  isActive={location.pathname.startsWith("/students")}
                />
                <SidebarLink
                  to="/teacher/courses"
                  label="Курсы"
                  hint="карты и боссы"
                  isActive={location.pathname.startsWith("/teacher/courses")}
                />
                <SidebarLink
                  to="/analytics"
                  label="Аналитика"
                  hint="доходы"
                  isActive={location.pathname === "/analytics"}
                />
              </>
            )}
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
              <div className="topbar-meta">
                <p className="tag">{formatDateOnly(new Date())}</p>
                <span className={`role-badge role-${learningRole}`}>
                  {isStudentMode ? "Роль: ученик (демо)" : "Роль: преподаватель"}
                </span>
                <Link className="role-switch-link" to="/settings">
                  Сменить роль
                </Link>
              </div>
              <h2 className="headline">{meta.title}</h2>
              <p className="subtle">{meta.subtitle}</p>
            </div>
            {isStudentMode ? (
              <div className="button-row">
                <Link className="ghost-button" to="/student/homework">
                  Мои задания
                </Link>
              </div>
            ) : (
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
            )}
          </section>

          {bannerStack}

          <Outlet />
        </main>
      </div>

      <Suspense fallback={null}>
        {rewriteStudentFormEnabled ? <RewriteStudentFormDialog /> : <StudentFormModal />}
        <LessonFormModal />
        <LessonOccurrenceModal />
      </Suspense>
      <RewardToastStack />
    </div>
  );
}
