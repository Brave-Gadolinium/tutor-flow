import { Suspense, lazy, type ReactNode } from "react";
import { createBrowserRouter, Navigate } from "react-router-dom";
import { AppShell } from "./layout/AppShell";
import { NotFoundPage } from "../pages/not-found/NotFoundPage";

const DashboardPage = lazy(() =>
  import("../pages/dashboard/DashboardPage").then((module) => ({
    default: module.DashboardPage,
  })),
);
const CalendarPage = lazy(() =>
  import("../pages/calendar/CalendarPage").then((module) => ({
    default: module.CalendarPage,
  })),
);
const StudentsPage = lazy(() =>
  import("../pages/students/StudentsPage").then((module) => ({
    default: module.StudentsPage,
  })),
);
const StudentDetailPage = lazy(() =>
  import("../pages/student-details/StudentDetailPage").then((module) => ({
    default: module.StudentDetailPage,
  })),
);
const SettingsPage = lazy(() =>
  import("../pages/settings/SettingsPage").then((module) => ({
    default: module.SettingsPage,
  })),
);
const CloudForgotPasswordPage = lazy(() => import("../modules/accounts/ui/CloudAccountSecurity").then((module) => ({ default: module.CloudForgotPasswordPage })));
const CloudResetPasswordPage = lazy(() => import("../modules/accounts/ui/CloudAccountSecurity").then((module) => ({ default: module.CloudResetPasswordPage })));
const AnalyticsPage = lazy(() =>
  import("../pages/analytics/AnalyticsPage").then((module) => ({
    default: module.AnalyticsPage,
  })),
);
const StudentHomePage = lazy(() =>
  import("../pages/student/StudentHomePage").then((module) => ({
    default: module.StudentHomePage,
  })),
);
const CourseMapPage = lazy(() =>
  import("../pages/student/CourseMapPage").then((module) => ({
    default: module.CourseMapPage,
  })),
);
const LessonActivityPage = lazy(() =>
  import("../pages/student/LessonActivityPage").then((module) => ({
    default: module.LessonActivityPage,
  })),
);
const BossPrepPage = lazy(() =>
  import("../pages/student/BossPrepPage").then((module) => ({
    default: module.BossPrepPage,
  })),
);
const HomeworkPage = lazy(() =>
  import("../pages/student/HomeworkPage").then((module) => ({
    default: module.HomeworkPage,
  })),
);
const AchievementsPage = lazy(() =>
  import("../pages/student/CharacterPage").then((module) => ({
    default: module.CharacterPage,
  })),
);
const LessonsPage = lazy(() =>
  import("../pages/lessons/LessonsPage").then((module) => ({
    default: module.LessonsPage,
  })),
);
const TeacherStudentLearningPage = lazy(() =>
  import("../pages/teacher-learning/TeacherStudentLearningPage").then((module) => ({
    default: module.TeacherStudentLearningPage,
  })),
);
const TeacherCoursesPage = lazy(() =>
  import("../pages/teacher-learning/TeacherCoursesPage").then((module) => ({
    default: module.TeacherCoursesPage,
  })),
);
const CourseEditorPage = lazy(() =>
  import("../pages/teacher-learning/CourseEditorPage").then((module) => ({
    default: module.CourseEditorPage,
  })),
);

function withSuspense(node: ReactNode) {
  return (
    <Suspense fallback={<div className="panel-card">Загрузка…</div>}>
      {node}
    </Suspense>
  );
}

const CloudLoginPage = lazy(() =>
  import("../modules/accounts/ui/CloudWorkspace").then((module) => ({
    default: module.CloudLoginPage,
  })),
);
const CloudJoinPage = lazy(() =>
  import("../modules/accounts/ui/CloudWorkspace").then((module) => ({
    default: module.CloudJoinPage,
  })),
);
const CloudTeacherPage = lazy(() =>
  import("../modules/accounts/ui/CloudWorkspace").then((module) => ({
    default: module.CloudTeacherPage,
  })),
);
const CloudScheduleTeacherPage = lazy(() =>
  import("../modules/accounts/ui/CloudWorkspace").then((module) => ({
    default: module.CloudScheduleTeacherPage,
  })),
);
const CloudOverviewTeacherPage = lazy(() =>
  import("../modules/accounts/ui/CloudAnalytics").then((module) => ({
    default: module.CloudOverviewTeacherPage,
  })),
);
const CloudAnalyticsTeacherPage = lazy(() =>
  import("../modules/accounts/ui/CloudAnalytics").then((module) => ({
    default: module.CloudAnalyticsTeacherPage,
  })),
);
const CloudSettingsPage = lazy(() =>
  import("../modules/accounts/ui/CloudSettings").then((module) => ({
    default: module.CloudSettingsPage,
  })),
);
const CloudCoursesTeacherPage = lazy(() =>
  import("../modules/accounts/ui/CloudCourses").then((module) => ({ default: module.CloudCoursesTeacherPage })),
);
const CloudQuestionBankTeacherPage = lazy(() =>
  import("../modules/accounts/ui/CloudQuestionBank").then((module) => ({ default: module.CloudQuestionBankTeacherPage })),
);
const CloudCoursesStudentPage = lazy(() =>
  import("../modules/accounts/ui/CloudCourses").then((module) => ({ default: module.CloudCoursesStudentPage })),
);
const CloudRewardsTeacherPage = lazy(() =>
  import("../modules/accounts/ui/CloudRewards").then((module) => ({ default: module.CloudRewardsTeacherPage })),
);
const CloudRewardsStudentPage = lazy(() =>
  import("../modules/accounts/ui/CloudRewards").then((module) => ({ default: module.CloudRewardsStudentPage })),
);
const CloudHomeworkTeacherPage = lazy(() =>
  import("../modules/accounts/ui/CloudHomework").then((module) => ({ default: module.CloudHomeworkTeacherPage })),
);
const CloudHomeworkStudentPage = lazy(() =>
  import("../modules/accounts/ui/CloudHomework").then((module) => ({ default: module.CloudHomeworkStudentPage })),
);
const CloudBossShopTeacherPage = lazy(() =>
  import("../modules/accounts/ui/CloudBossShop").then((module) => ({ default: module.CloudBossShopTeacherPage })),
);
const CloudBossShopStudentPage = lazy(() =>
  import("../modules/accounts/ui/CloudBossShop").then((module) => ({ default: module.CloudBossShopStudentPage })),
);
const CloudStudentPage = lazy(() =>
  import("../modules/accounts/ui/CloudWorkspace").then((module) => ({
    default: module.CloudStudentPage,
  })),
);

export const router = createBrowserRouter([
  {
    path: "/login",
    element: withSuspense(<CloudLoginPage />),
    errorElement: <NotFoundPage />,
  },
  {
    path: "/join",
    element: withSuspense(<CloudJoinPage />),
    errorElement: <NotFoundPage />,
  },
  {
    path: "/forgot-password",
    element: withSuspense(<CloudForgotPasswordPage />),
    errorElement: <NotFoundPage />,
  },
  {
    path: "/reset-password",
    element: withSuspense(<CloudResetPasswordPage />),
    errorElement: <NotFoundPage />,
  },
  {
    path: "/app/teacher",
    element: withSuspense(<CloudTeacherPage />),
    errorElement: <NotFoundPage />,
  },
  {
    path: "/app/teacher/schedule",
    element: withSuspense(<CloudScheduleTeacherPage />),
    errorElement: <NotFoundPage />,
  },
  {
    path: "/app/teacher/overview",
    element: withSuspense(<CloudOverviewTeacherPage />),
    errorElement: <NotFoundPage />,
  },
  {
    path: "/app/teacher/analytics",
    element: withSuspense(<CloudAnalyticsTeacherPage />),
    errorElement: <NotFoundPage />,
  },
  { path: "/app/teacher/courses", element: withSuspense(<CloudCoursesTeacherPage />), errorElement: <NotFoundPage /> },
  { path: "/app/teacher/question-bank", element: withSuspense(<CloudQuestionBankTeacherPage />), errorElement: <NotFoundPage /> },
  { path: "/app/student/courses", element: withSuspense(<CloudCoursesStudentPage />), errorElement: <NotFoundPage /> },
  { path: "/app/teacher/rewards", element: withSuspense(<CloudRewardsTeacherPage />), errorElement: <NotFoundPage /> },
  { path: "/app/student/rewards", element: withSuspense(<CloudRewardsStudentPage />), errorElement: <NotFoundPage /> },
  { path: "/app/teacher/homework", element: withSuspense(<CloudHomeworkTeacherPage />), errorElement: <NotFoundPage /> },
  { path: "/app/student/homework", element: withSuspense(<CloudHomeworkStudentPage />), errorElement: <NotFoundPage /> },
  { path: "/app/teacher/shop", element: withSuspense(<CloudBossShopTeacherPage />), errorElement: <NotFoundPage /> },
  { path: "/app/student/shop", element: withSuspense(<CloudBossShopStudentPage />), errorElement: <NotFoundPage /> },
  {
    path: "/app/student",
    element: withSuspense(<CloudStudentPage />),
    errorElement: <NotFoundPage />,
  },
  {
    path: "/app/settings",
    element: withSuspense(<CloudSettingsPage />),
    errorElement: <NotFoundPage />,
  },
  {
    path: "/app",
    element: <Navigate to="/login" replace />,
  },
  {
    path: "/",
    element: <AppShell />,
    errorElement: <NotFoundPage />,
    children: [
      {
        index: true,
        element: withSuspense(<DashboardPage />),
      },
      {
        path: "calendar",
        element: withSuspense(<CalendarPage />),
      },
      {
        path: "students",
        element: withSuspense(<StudentsPage />),
      },
      {
        path: "students/:studentId",
        element: withSuspense(<StudentDetailPage />),
      },
      {
        path: "settings",
        element: withSuspense(<SettingsPage />),
      },
      {
        path: "analytics",
        element: withSuspense(<AnalyticsPage />),
      },
      {
        path: "student",
        element: withSuspense(<StudentHomePage />),
      },
      {
        path: "student/course/:courseId",
        element: withSuspense(<CourseMapPage />),
      },
      {
        path: "student/course/:courseId/lesson",
        element: withSuspense(<LessonActivityPage />),
      },
      {
        path: "student/course/:courseId/boss",
        element: withSuspense(<BossPrepPage />),
      },
      {
        path: "student/homework",
        element: withSuspense(<HomeworkPage />),
      },
      {
        path: "student/achievements",
        element: withSuspense(<AchievementsPage />),
      },
      {
        path: "lessons",
        element: withSuspense(<LessonsPage />),
      },
      {
        path: "teacher/students/:studentId/learning",
        element: withSuspense(<TeacherStudentLearningPage />),
      },
      {
        path: "teacher/courses",
        element: withSuspense(<TeacherCoursesPage />),
      },
      {
        path: "teacher/courses/:courseId",
        element: withSuspense(<CourseEditorPage />),
      },
      {
        path: "*",
        element: <NotFoundPage />,
      },
    ],
  },
]);
