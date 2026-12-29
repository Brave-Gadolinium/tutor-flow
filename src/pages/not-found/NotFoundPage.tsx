import { isRouteErrorResponse, Link, useRouteError } from "react-router-dom";

export function NotFoundPage() {
  const error = useRouteError();
  const isMissingRoute = !error || (isRouteErrorResponse(error) && error.status === 404);

  return (
    <main className="not-found-page" aria-labelledby="not-found-title">
      <div className="not-found-page__card">
        <p className="tag">{isMissingRoute ? "404" : "Ошибка"}</p>
        <h1 id="not-found-title">{isMissingRoute ? "Страница не найдена" : "Не удалось открыть страницу"}</h1>
        <p className="section-copy">
          {isMissingRoute
            ? "Проверьте адрес или вернитесь на главный экран Tutor Flow."
            : "Попробуйте вернуться на главный экран и повторить действие."}
        </p>
        <div className="button-row">
          {!isMissingRoute ? <button className="button" type="button" onClick={() => window.location.reload()}>Повторить</button> : null}
          <Link className="button" to="/">На главную</Link>
        </div>
      </div>
    </main>
  );
}
