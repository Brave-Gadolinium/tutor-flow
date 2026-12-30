import { isRouteErrorResponse, Link, useRouteError } from "react-router-dom";

export function NotFoundPage() {
  const error = useRouteError();
  const isMissingRoute = !error || (isRouteErrorResponse(error) && error.status === 404);

  return (
    <main className="tf-app" aria-labelledby="not-found-title">
      <div className="tf-card" style={{ maxWidth: 560, margin: "10vh auto", padding: 28 }}>
        <p className="tf-page-eyebrow">{isMissingRoute ? "404" : "Ошибка"}</p>
        <h1 id="not-found-title" className="tf-page-title">
          {isMissingRoute ? "Страница не найдена" : "Не удалось открыть страницу"}
        </h1>
        <p>
          {isMissingRoute
            ? "Проверьте адрес или перейдите ко входу в Tutor Flow."
            : "Попробуйте обновить страницу или перейдите ко входу в Tutor Flow."}
        </p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
          {!isMissingRoute ? (
            <button className="tf-btn tf-btn--secondary" type="button" onClick={() => window.location.reload()}>
              Повторить
            </button>
          ) : null}
          <Link className="tf-btn tf-btn--primary" to="/login">Ко входу</Link>
        </div>
      </div>
    </main>
  );
}
