import { Suspense, lazy, type ReactNode } from "react";
import { createBrowserRouter } from "react-router-dom";
import { AppShell } from "./layout/AppShell";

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
const AnalyticsPage = lazy(() =>
  import("../pages/analytics/AnalyticsPage").then((module) => ({
    default: module.AnalyticsPage,
  })),
);

function withSuspense(node: ReactNode) {
  return (
    <Suspense fallback={<div className="panel-card">Загрузка…</div>}>
      {node}
    </Suspense>
  );
}

export const router = createBrowserRouter([
  {
    path: "/",
    element: <AppShell />,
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
    ],
  },
]);
