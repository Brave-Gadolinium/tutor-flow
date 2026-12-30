import { Suspense, lazy, type ComponentType, type ReactNode } from "react";
import { createBrowserRouter, Navigate } from "react-router-dom";
import { NotFoundPage } from "../modules/accounts/ui/CloudNotFound";

type PageModule = { default: ComponentType };

function page(loader: () => Promise<PageModule>): ReactNode {
  const Component = lazy(loader);
  return (
    <Suspense fallback={<div className="tf-app" role="status" aria-live="polite">Загрузка…</div>}>
      <Component />
    </Suspense>
  );
}

const workspace = () => import("../modules/accounts/ui/CloudWorkspace");
const security = () => import("../modules/accounts/ui/CloudAccountSecurity");
const analytics = () => import("../modules/accounts/ui/CloudAnalytics");
const courses = () => import("../modules/accounts/ui/CloudCourses");
const questionBank = () => import("../modules/accounts/ui/CloudQuestionBank");
const rewards = () => import("../modules/accounts/ui/CloudRewards");
const homework = () => import("../modules/accounts/ui/CloudHomework");
const shop = () => import("../modules/accounts/ui/CloudBossShop");
const settings = () => import("../modules/accounts/ui/CloudSettings");

export const router = createBrowserRouter([
  { path: "/", element: <Navigate to="/login" replace /> },
  { path: "/app", element: <Navigate to="/login" replace /> },
  { path: "/login", element: page(() => workspace().then((m) => ({ default: m.CloudLoginPage }))), errorElement: <NotFoundPage /> },
  { path: "/join", element: page(() => workspace().then((m) => ({ default: m.CloudJoinPage }))), errorElement: <NotFoundPage /> },
  { path: "/forgot-password", element: page(() => security().then((m) => ({ default: m.CloudForgotPasswordPage }))), errorElement: <NotFoundPage /> },
  { path: "/reset-password", element: page(() => security().then((m) => ({ default: m.CloudResetPasswordPage }))), errorElement: <NotFoundPage /> },
  { path: "/app/teacher", element: page(() => workspace().then((m) => ({ default: m.CloudTeacherPage }))), errorElement: <NotFoundPage /> },
  { path: "/app/teacher/schedule", element: page(() => workspace().then((m) => ({ default: m.CloudScheduleTeacherPage }))), errorElement: <NotFoundPage /> },
  { path: "/app/teacher/overview", element: page(() => analytics().then((m) => ({ default: m.CloudOverviewTeacherPage }))), errorElement: <NotFoundPage /> },
  { path: "/app/teacher/analytics", element: page(() => analytics().then((m) => ({ default: m.CloudAnalyticsTeacherPage }))), errorElement: <NotFoundPage /> },
  { path: "/app/teacher/courses", element: page(() => courses().then((m) => ({ default: m.CloudCoursesTeacherPage }))), errorElement: <NotFoundPage /> },
  { path: "/app/teacher/question-bank", element: page(() => questionBank().then((m) => ({ default: m.CloudQuestionBankTeacherPage }))), errorElement: <NotFoundPage /> },
  { path: "/app/teacher/rewards", element: page(() => rewards().then((m) => ({ default: m.CloudRewardsTeacherPage }))), errorElement: <NotFoundPage /> },
  { path: "/app/teacher/homework", element: page(() => homework().then((m) => ({ default: m.CloudHomeworkTeacherPage }))), errorElement: <NotFoundPage /> },
  { path: "/app/teacher/shop", element: page(() => shop().then((m) => ({ default: m.CloudBossShopTeacherPage }))), errorElement: <NotFoundPage /> },
  { path: "/app/student", element: page(() => workspace().then((m) => ({ default: m.CloudStudentPage }))), errorElement: <NotFoundPage /> },
  { path: "/app/student/courses", element: page(() => courses().then((m) => ({ default: m.CloudCoursesStudentPage }))), errorElement: <NotFoundPage /> },
  { path: "/app/student/rewards", element: page(() => rewards().then((m) => ({ default: m.CloudRewardsStudentPage }))), errorElement: <NotFoundPage /> },
  { path: "/app/student/homework", element: page(() => homework().then((m) => ({ default: m.CloudHomeworkStudentPage }))), errorElement: <NotFoundPage /> },
  { path: "/app/student/shop", element: page(() => shop().then((m) => ({ default: m.CloudBossShopStudentPage }))), errorElement: <NotFoundPage /> },
  { path: "/app/settings", element: page(() => settings().then((m) => ({ default: m.CloudSettingsPage }))), errorElement: <NotFoundPage /> },
  { path: "*", element: <NotFoundPage /> },
]);
