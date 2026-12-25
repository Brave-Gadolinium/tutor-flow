import { useEffect } from "react";
import { useUiStore, type RewardToastData } from "../../app/stores/uiStore";

function ToastItem({ toast }: { toast: RewardToastData }) {
  const dismissRewardToast = useUiStore((state) => state.dismissRewardToast);

  useEffect(() => {
    const timeout = window.setTimeout(() => dismissRewardToast(toast.id), 6500);
    return () => window.clearTimeout(timeout);
  }, [dismissRewardToast, toast.id]);

  const tone = toast.tone ?? "info";
  return (
    <div className={`reward-toast tone-${tone}`} role="status" aria-live="polite">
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
