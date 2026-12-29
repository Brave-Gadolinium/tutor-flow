import { Component, type ErrorInfo, type ReactNode } from "react";

/** Последний рубеж для ошибок отрисовки: не оставляет пустой экран и даёт безопасный повтор. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error, info: ErrorInfo) {
    // Не выводим stack/секреты в DOM и логи; сообщение нужно только для диагностики разработчика.
    console.warn("Tutor Flow UI recovered from a render error", error.name, info.componentStack?.split("\n")[1]?.trim());
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="not-found-page" aria-labelledby="ui-error-title">
        <div className="not-found-page__card">
          <p className="tag">Ошибка интерфейса</p>
          <h1 id="ui-error-title">Не удалось показать раздел</h1>
          <p className="section-copy">Данные не отправлялись повторно. Попробуйте показать раздел заново; если ошибка останется, вернитесь на главный экран.</p>
          <div className="button-row">
            <button className="button" type="button" onClick={() => this.setState({ failed: false })}>Повторить</button>
            <a className="ghost-button" href="/app/teacher">На главную</a>
          </div>
        </div>
      </main>
    );
  }
}
