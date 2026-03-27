import { type PropsWithChildren, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { LessonStatus } from "../../entities/lesson/model";

export function PanelCard({ children, className }: PropsWithChildren<{ className?: string }>) {
  return <section className={`panel-card${className ? ` ${className}` : ""}`}>{children}</section>;
}

export function SurfaceCard({ children, className }: PropsWithChildren<{ className?: string }>) {
  return <section className={`surface-card${className ? ` ${className}` : ""}`}>{children}</section>;
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <h3 className="section-title">{title}</h3>
      <p className="section-copy">{description}</p>
      {action ? <div className="button-row" style={{ justifyContent: "center", marginTop: 14 }}>{action}</div> : null}
    </div>
  );
}

export function Modal({
  title,
  description,
  children,
  onClose,
}: PropsWithChildren<{
  title: string;
  description?: string;
  onClose: () => void;
}>) {
  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div className="modal-card" onClick={(event) => event.stopPropagation()} role="dialog" aria-modal="true">
        <div className="section-header">
          <div>
            <h2 className="section-title">{title}</h2>
            {description ? <p className="section-copy">{description}</p> : null}
          </div>
          <button type="button" className="ghost-button" onClick={onClose}>
            Закрыть
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function StatusTag({ status }: { status: LessonStatus }) {
  const content =
    status === "completed"
      ? { className: "success", label: "Состоялся" }
      : status === "cancelled"
        ? { className: "danger", label: "Не состоялся" }
        : { className: "warning", label: "Запланирован" };

  return <span className={`tag ${content.className}`}>{content.label}</span>;
}

export function SidebarLink({
  to,
  label,
  hint,
  isActive,
}: {
  to: string;
  label: string;
  hint: string;
  isActive: boolean;
}) {
  return (
    <Link className={`nav-link${isActive ? " active" : ""}`} to={to}>
      <span>{label}</span>
      <span style={{ color: "rgba(244, 241, 232, 0.56)", fontSize: "0.86rem" }}>{hint}</span>
    </Link>
  );
}
