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
      <main className="tf-app" aria-labelledby="ui-error-title">
        <div className="tf-card" style={{ maxWidth: 560, margin: "10vh auto", padding: 28 }}>
          <p className="tf-page-eyebrow">Ошибка интерфейса</p>
          <h1 id="ui-error-title" className="tf-page-title">Не удалось показать раздел</h1>
          <p>Данные не отправлялись повторно. Попробуйте показать раздел заново или вернитесь ко входу.</p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
            <button className="tf-btn tf-btn--primary" type="button" onClick={() => this.setState({ failed: false })}>
              Повторить
            </button>
            <a className="tf-btn tf-btn--secondary" href="/login">Ко входу</a>
          </div>
        </div>
      </main>
    );
  }
}
