import { useEffect, useId, useRef, type PropsWithChildren, type ReactNode } from "react";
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
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    if (!dialog) return undefined;

    const focusableSelector =
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const getFocusable = () =>
      Array.from(dialog.querySelectorAll<HTMLElement>(focusableSelector)).filter(
        (element) => element.getAttribute("aria-hidden") !== "true",
      );

    (closeButtonRef.current ?? getFocusable()[0] ?? dialog).focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;

      const focusable = getFocusable();
      if (focusable.length === 0) {
        event.preventDefault();
        dialogRef.current?.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      previousFocus?.focus();
    };
  }, []);

  return (
    <div className="modal-backdrop" role="presentation">
      <div
        ref={dialogRef}
        className="modal-card"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
      >
        <div className="section-header">
          <div>
            <h2 id={titleId} className="section-title">{title}</h2>
            {description ? <p id={descriptionId} className="section-copy">{description}</p> : null}
          </div>
          <button ref={closeButtonRef} type="button" className="ghost-button" onClick={onClose}>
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
