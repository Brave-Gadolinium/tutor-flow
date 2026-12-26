import { useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../../shared/db/appDb";
import {
  equipItem,
  getCharacterItems,
  purchaseItem,
} from "../../shared/services/characterService";
import { EmptyState } from "../../shared/ui/components";
import { useUiStore } from "../../app/stores/uiStore";

export interface CharacterInventoryProps {
  studentId: string;
}

const SLOT_LABEL: Record<string, string> = {
  avatar: "Аватар",
  background: "Фон",
  badge: "Значок",
  frame: "Рамка",
  accessory: "Аксессуар",
};

export function CharacterInventory({ studentId }: CharacterInventoryProps) {
  const pushToast = useUiStore((state) => state.pushRewardToast);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const items = useLiveQuery(() => getCharacterItems(), []);
  const inventory = useLiveQuery(
    () => db.studentInventoryItems.where("studentId").equals(studentId).toArray(),
    [studentId],
  );
  const profile = useLiveQuery(
    () => db.studentProfiles.where("studentId").equals(studentId).first(),
    [studentId],
  );

  const ownedByItemId = useMemo(
    () => new Map((inventory ?? []).map((entry) => [entry.itemId, entry] as const)),
    [inventory],
  );

  async function handleAction(itemId: string, title: string, owned: boolean) {
    setError("");
    setBusyItemId(itemId);
    try {
      if (owned) {
        await equipItem(studentId, itemId);
        pushToast({ title: "Предмет надет", description: title, tone: "info" });
      } else {
        await purchaseItem(studentId, itemId);
        pushToast({ title: "Покупка совершена", description: `${title} — уже в инвентаре.`, tone: "info" });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось выполнить действие.");
    } finally {
      setBusyItemId(null);
    }
  }

  if (items === undefined || inventory === undefined || profile === undefined) {
    return <p className="section-copy">Загружаем косметику…</p>;
  }

  return (
    <div className="inventory-section">
      <div className="inventory-head">
        <div>
          <h3>Косметика персонажа</h3>
          <p className="section-copy">
            Предметы меняют только внешний вид: аватар, фон, рамку и значок. Они не влияют на оценки и доступ к занятиям.
          </p>
        </div>
        <span className="tag">Баланс: {profile?.coinsBalance ?? 0} монет</span>
      </div>
      {error ? <p className="error-text" role="alert">{error}</p> : null}
      {items.length === 0 ? (
        <EmptyState title="Магазин пуст" description="Косметические предметы скоро появятся." />
      ) : (
        <div className="inventory-grid">
          {items.map((item) => {
            const owned = ownedByItemId.get(item.id);
            const equipped = Boolean(owned?.equipped);
            const canAfford = (profile?.coinsBalance ?? 0) >= item.priceCoins;
            return (
              <article key={item.id} className={`inventory-card${equipped ? " inventory-equipped" : ""}`}>
                <span className="eyebrow">{SLOT_LABEL[item.slot] ?? item.slot}</span>
                <h4>{item.title}</h4>
                <p className="section-copy">{item.priceCoins > 0 ? `${item.priceCoins} монет` : "Бесплатно"}</p>
                <div className="button-row">
                  {owned ? (
                    <button
                      type="button"
                      className={equipped ? "ghost-button" : "button"}
                      disabled={equipped || busyItemId === item.id}
                      onClick={() => void handleAction(item.id, item.title, true)}
                    >
                      {equipped ? "Надето" : busyItemId === item.id ? "Надеваем…" : "Надеть"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="button"
                      disabled={busyItemId === item.id || !canAfford}
                      title={!canAfford ? "Недостаточно монет" : undefined}
                      onClick={() => void handleAction(item.id, item.title, false)}
                    >
                      {busyItemId === item.id ? "Покупаем…" : canAfford ? "Купить" : "Недостаточно монет"}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
