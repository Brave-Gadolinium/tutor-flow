import { useEffect, useRef } from "react";
import { useUiStore, type RewardToastData } from "../../app/stores/uiStore";

const TOAST_LIFETIME_MS = 8000;

function ToastItem({ toast }: { toast: RewardToastData }) {
  const dismissRewardToast = useUiStore((state) => state.dismissRewardToast);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef(0);
  const remainingRef = useRef(TOAST_LIFETIME_MS);

  const resume = () => {
    if (timerRef.current !== null) return;
    startedAtRef.current = Date.now();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      dismissRewardToast(toast.id);
    }, Math.max(400, remainingRef.current));
  };

  const pause = () => {
    if (timerRef.current === null) return;
    window.clearTimeout(timerRef.current);
    timerRef.current = null;
    remainingRef.current = Math.max(400, remainingRef.current - (Date.now() - startedAtRef.current));
  };

  useEffect(() => {
    resume();
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
    // Запускаем таймер один раз для каждого уведомления.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast.id]);

  const tone = toast.tone ?? "info";
  return (
    <div
      className={`reward-toast tone-${tone}`}
      role="status"
      aria-live="polite"
      onMouseEnter={pause}
      onMouseLeave={resume}
      onFocus={pause}
      onBlur={resume}
    >
      <div className="reward-toast-body">
        <strong>{toast.title}</strong>
        {toast.description ? <span>{toast.description}</span> : null}
        {typeof toast.coins === "number" || typeof toast.xp === "number" ? (
          <div className="reward-toast-amounts">
            {typeof toast.coins === "number" ? (
              <span className="reward-chip">+{toast.coins} монет</span>
            ) : null}
            {typeof toast.xp === "number" ? (
              <span className="reward-chip xp">+{toast.xp} XP</span>
            ) : null}
          </div>
        ) : null}
      </div>
      <button
        type="button"
        className="reward-toast-close"
        aria-label="Закрыть уведомление"
        onClick={() => dismissRewardToast(toast.id)}
      >
        ×
      </button>
    </div>
  );
}

export function RewardToastStack() {
  const rewardToasts = useUiStore((state) => state.rewardToasts);
  if (rewardToasts.length === 0) return null;
  return (
    <div className="reward-toast-stack" aria-label="Уведомления о наградах">
      {rewardToasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} />
      ))}
    </div>
  );
}
