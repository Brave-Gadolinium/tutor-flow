import type { ButtonHTMLAttributes, CSSProperties, PropsWithChildren, ReactNode } from "react";

type ButtonVariant = "primary" | "secondary" | "danger";

export function Button({
  variant = "primary",
  size = "medium",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: "small" | "medium" | "large";
}) {
  return (
    <button
      {...props}
      className={`ui-button ui-button--${variant} ui-button--${size}${className ? ` ${className}` : ""}`}
    />
  );
}

export function Card({ children, className }: PropsWithChildren<{ className?: string }>) {
  return <section className={`ui-card${className ? ` ${className}` : ""}`}>{children}</section>;
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <header className="ui-page-header">
      <div>
        <h1 className="ui-page-header__title">{title}</h1>
        {description ? <p className="ui-page-header__description">{description}</p> : null}
      </div>
      {actions ? <div className="ui-page-header__actions">{actions}</div> : null}
    </header>
  );
}

export function EmptyState({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return (
    <div className="ui-state" role="status">
      <h2>{title}</h2>
      <p>{description}</p>
      {action ? <div className="ui-state__action">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return (
    <div className="ui-state ui-state--error" role="alert">
      <h2>{title}</h2>
      <p>{description}</p>
      {action ? <div className="ui-state__action">{action}</div> : null}
    </div>
  );
}

export function Skeleton({ width = "100%", height = "1rem" }: { width?: CSSProperties["width"]; height?: CSSProperties["height"] }) {
  return <div className="ui-skeleton" role="status" aria-label="Загрузка" style={{ width, height }} />;
}

export function ResponsiveContainer({ children, className }: PropsWithChildren<{ className?: string }>) {
  return <div className={`ui-responsive-container${className ? ` ${className}` : ""}`}>{children}</div>;
}
