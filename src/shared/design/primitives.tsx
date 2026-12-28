import {
  forwardRef,
  useEffect,
  useRef,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "./icons";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "quiet" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

export function buttonClassName(
  variant: ButtonVariant = "primary",
  size: ButtonSize = "md",
  extra?: string,
) {
  return ["tf-btn", `tf-btn--${variant}`, `tf-btn--${size}`, extra].filter(Boolean).join(" ");
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", loading = false, className, children, disabled, type, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type ?? "button"}
      className={buttonClassName(variant, size, className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {children}
    </button>
  );
});

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Обязательное доступное имя: у кнопки только иконка. */
  label: string;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, className, children, type, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type ?? "button"}
      className={["tf-icon-btn", className].filter(Boolean).join(" ")}
      aria-label={label}
      {...rest}
    >
      {children}
    </button>
  );
});

export type CardProps = HTMLAttributes<HTMLDivElement>;

export function Card({ className, ...rest }: CardProps) {
  return <div className={["tf-card", className].filter(Boolean).join(" ")} {...rest} />;
}

export interface FieldRenderProps {
  id: string;
  invalid: boolean;
  describedBy: string | undefined;
}

export interface FieldProps {
  id: string;
  className?: string;
  label: ReactNode;
  required?: boolean;
  hint?: ReactNode;
  error?: string | null;
  children: (control: FieldRenderProps) => ReactNode;
}

/**
 * Поле связывает подпись, подсказку и ошибку с контролом через aria-*.
 * Контрол передаётся функцией, чтобы разметка оставалась явной.
 */
export function Field({ id, label, required = false, hint, error, className, children }: FieldProps) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className={className ? `tf-field ${className}` : "tf-field"}>
      <label className="tf-field__label" htmlFor={id}>
        {label}
        {required ? (
          <>
            {" "}
            <span className="tf-field__required" aria-hidden="true">
              *
            </span>
          </>
        ) : null}
      </label>
      {children({ id, invalid: Boolean(error), describedBy })}
      {hint ? (
        <p className="tf-field__hint" id={hintId}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p className="tf-field-error" id={errorId} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export type AlertTone = "danger" | "warning" | "info" | "success";

export interface AlertProps {
  tone?: AlertTone;
  title?: ReactNode;
  children?: ReactNode;
}

export function Alert({ tone = "danger", title, children }: AlertProps) {
  return (
    <div
      className={`tf-alert tf-alert--${tone}`}
      role={tone === "danger" || tone === "warning" ? "alert" : "status"}
    >
      {title ? <strong>{title}</strong> : null}
      {children ? <p>{children}</p> : null}
    </div>
  );
}

export interface StateMessageProps {
  icon?: IconName;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  tone?: "neutral" | "danger";
}

export function StateMessage({
  icon = "alert",
  title,
  description,
  action,
  tone = "neutral",
}: StateMessageProps) {
  return (
    <div
      className="tf-state"
      role={tone === "danger" ? "alert" : "status"}
      style={tone === "danger" ? { color: "var(--tf-danger)" } : undefined}
    >
      <span
        className="tf-state__icon"
        style={tone === "danger" ? { background: "var(--tf-danger-bg)" } : undefined}
      >
        <Icon name={icon} size={22} />
      </span>
      <p className="tf-state__title">{title}</p>
      {description ? <p className="tf-state__text">{description}</p> : null}
      {action ? <div>{action}</div> : null}
    </div>
  );
}

export function Spinner({ size = 28 }: { size?: number }) {
  return (
    <svg
      className="tf-spinner"
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="14" cy="14" r="11" stroke="currentColor" strokeOpacity="0.18" strokeWidth="3" />
      <path d="M14 3a11 11 0 0 1 11 11" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  labelledBy: string;
  describedBy?: string;
  /** false — диалог нельзя закрыть Escape/кликом по фону (например, пока идёт сохранение). */
  dismissible?: boolean;
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** Изменение ключа повторяет установку начального фокуса (после загрузки данных). */
  focusKey?: string | number;
  className?: string;
  overlayTestId?: string;
  children: ReactNode;
}

/**
 * Общий диалог: портал, блокировка прокрутки, Escape, ловушка Tab и возврат фокуса.
 * Визуальные токены — утверждённое направление «Тёплая бумага» (.tf-*).
 */
export function Dialog({
  open,
  onClose,
  labelledBy,
  describedBy,
  dismissible = true,
  initialFocusRef,
  focusKey,
  className,
  overlayTestId,
  children,
}: DialogProps) {
  const dialogRef = useRef<HTMLElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const previousOverflowRef = useRef("");
  const focusAssignedRef = useRef<string | number | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    restoreFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    previousOverflowRef.current = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // Фон вне портала не только недоступен мышью, но и исключён из дерева
    // доступности: Tab-ловушка сама по себе не скрывает его от скринридера.
    const overlay = overlayRef.current;
    const inertBackground: Array<{ element: HTMLElement; wasInert: boolean }> = [];
    for (const child of Array.from(document.body.children)) {
      if (child === overlay || !(child instanceof HTMLElement)) {
        continue;
      }
      inertBackground.push({ element: child, wasInert: child.inert === true });
      child.inert = true;
    }
    return () => {
      for (const { element, wasInert } of inertBackground) {
        element.inert = wasInert;
      }
      document.body.style.overflow = previousOverflowRef.current;
      const target = restoreFocusRef.current;
      restoreFocusRef.current = null;
      if (target?.isConnected) {
        target.focus();
      }
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      focusAssignedRef.current = null;
      return;
    }
    const key = focusKey ?? "initial";
    if (focusAssignedRef.current === key) {
      return;
    }
    const target =
      initialFocusRef?.current ??
      dialogRef.current?.querySelector<HTMLElement>(FOCUSABLE) ??
      dialogRef.current;
    if (!target) {
      return;
    }
    target.focus();
    focusAssignedRef.current = key;
  }, [open, focusKey, initialFocusRef]);

  if (!open) {
    return null;
  }

  function handleOverlayMouseDown(event: MouseEvent<HTMLDivElement>) {
    if (event.target === event.currentTarget && dismissible) {
      onClose();
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (dismissible) {
        onClose();
      }
      return;
    }
    if (event.key !== "Tab") {
      return;
    }
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE));
    if (focusable.length === 0) {
      event.preventDefault();
      dialog.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey) {
      if (document.activeElement === first || !dialog.contains(document.activeElement)) {
        event.preventDefault();
        last.focus();
      }
    } else if (document.activeElement === last || !dialog.contains(document.activeElement)) {
      event.preventDefault();
      first.focus();
    }
  }

  return createPortal(
    <div
      ref={overlayRef}
      className="tf-dialog-overlay"
      data-testid={overlayTestId}
      onMouseDown={handleOverlayMouseDown}
    >
      <section
        ref={dialogRef}
        className={["tf-dialog", className].filter(Boolean).join(" ")}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        {children}
      </section>
    </div>,
    document.body,
  );
}
