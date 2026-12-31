import React from "react";
import ReactDOM from "react-dom/client";
import { RouterProvider } from "react-router-dom";
import { router } from "./app/router";
import { ErrorBoundary } from "./app/ErrorBoundary";
import "./shared/design/base.css";
import "./shared/design/tokens.css";
import "./shared/design/design.css";
import "./shared/design/adventure-theme.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary><RouterProvider router={router} /></ErrorBoundary>
  </React.StrictMode>,
);
