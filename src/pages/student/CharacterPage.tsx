import { useState, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { useGameStudent } from "../../shared/ui/useGameStudent";
import { getAchievementStates } from "../../shared/services/achievementService";
import { getCharacterItems, getInventoryWithItems, purchaseItem, equipItem, unequipItem } from "../../shared/services/characterService";
import { getStudentLearningSummary } from "../../shared/services/learningService";
import { useUiStore } from "../../app/stores/uiStore";
import { GameIcon } from "../../shared/ui/GameIcon";
import { formatNumber } from "../../shared/lib/gameFormat";
import type { CharacterItem } from "../../entities/learning/model";

type InvTab = "frame" | "badge" | "background" | "accessory";
type ShopTab = "all" | InvTab;

const INV_TABS: Array<{ id: InvTab; label: string }> = [
  { id: "frame", label: "Рамки" },
  { id: "badge", label: "Значки" },
  { id: "background", label: "Фоны" },
  { id: "accessory", label: "Аксессуары" },
];

const ACH_STYLE: Record<string, { img: string; description: string; coins: number }> = {
  first_lesson: { img: "/game/ach-book.png", description: "Ты провёл(а) свой первый урок в Tutor Flow.", coins: 100 },
  five_lessons: { img: "/game/ach-fire.png", description: "Ты занимался(ась) 3 дня подряд. Отличный темп!", coins: 200 },
  first_boss: { img: "/game/ach-dragon.png", description: "Ты победил(а) своего первого босса!", coins: 300 },
  level_5: { img: "/game/ach-shield.png", description: "Ты достиг(ла) 5 уровня! Продолжай развиваться!", coins: 500 },
  first_homework: { img: "/game/ach-book.png", description: "Первое проверенное домашнее задание с наградой.", coins: 50 },
  homework_streak_3: { img: "/game/ach-fire.png", description: "Три домашних задания подряд — отличная серия!", coins: 80 },
  boss_without_hints: { img: "/game/ach-dragon.png", description: "Победа над боссом с бонусом, без подсказок.", coins: 120 },
};

const ACH_ORDER = ["first_lesson", "five_lessons", "first_boss", "level_5", "first_homework", "homework_streak_3", "boss_without_hints"];

const SHOP_ORDER = ["item_accessory_crown", "item_accessory_headphones", "item_bg_dawn", "item_frame_elite"];

const SHOP_META: Record<string, { rarity: string; gradient: string }> = {
  "item_accessory_crown": { rarity: "Редкий аксессуар", gradient: "gold" },
  "item_accessory_headphones": { rarity: "Аксессуар", gradient: "cyan" },
  "item_bg_dawn": { rarity: "Фон профиля", gradient: "sunrise" },
  "item_frame_elite": { rarity: "Рамка аватара", gradient: "violet" },
};

const INV_TAB_IDS = INV_TABS.map((tab) => tab.id);
const SHOP_TAB_IDS: ShopTab[] = ["all", ...INV_TAB_IDS];

function matchesTab(item: CharacterItem, tab: InvTab): boolean {
  if (tab === "accessory") return item.slot === "accessory" || item.slot === "avatar";
  return item.slot === tab;
}

function handleTabKeys<T extends string>(
  event: KeyboardEvent<HTMLButtonElement>,
  ids: readonly T[],
  current: T,
  select: (id: T) => void,
) {
  const index = ids.indexOf(current);
  let next = -1;
  if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (index + 1) % ids.length;
  else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (index - 1 + ids.length) % ids.length;
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = ids.length - 1;
  if (next < 0) return;
  event.preventDefault();
  select(ids[next]);
  const buttons = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
  requestAnimationFrame(() => buttons?.[next]?.focus());
}

export function CharacterPage() {
  const { selectedId: studentId } = useGameStudent();
  const pushRewardToast = useUiStore((state) => state.pushRewardToast);
  const [invTab, setInvTab] = useState<InvTab>("frame");
  const [shopTab, setShopTab] = useState<ShopTab>("all");
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const achievements = useLiveQuery(
    () => (studentId ? getAchievementStates(studentId) : Promise.resolve([])),
    [studentId],
  );
  const catalog = useLiveQuery(() => getCharacterItems(), []);
  const inventory = useLiveQuery(
    () => (studentId ? getInventoryWithItems(studentId) : Promise.resolve([])),
    [studentId],
  );
  const summary = useLiveQuery(
    () => (studentId ? getStudentLearningSummary(studentId) : Promise.resolve(null)),
    [studentId],
  );

  const items = catalog ?? [];
  const owned = inventory ?? [];
  const profile = summary?.profile;
  const ownedIds = new Set(owned.map((entry) => entry.inventory.itemId));
  const equippedIds = new Set(owned.filter((entry) => entry.inventory.equipped).map((entry) => entry.inventory.itemId));

  const tabItems = items.filter((item) => matchesTab(item, invTab));
  const activeSelectedId = (() => {
    if (selectedItemId && tabItems.some((item) => item.id === selectedItemId)) return selectedItemId;
    return tabItems.find((item) => ownedIds.has(item.id))?.id ?? tabItems[0]?.id ?? null;
  })();
  const selectedItem = items.find((item) => item.id === activeSelectedId) ?? null;
  const selectedOwned = activeSelectedId ? owned.find((entry) => entry.inventory.itemId === activeSelectedId) : undefined;

  const shopItems = [...items]
    .filter((item) => item.slot !== "avatar")
    .filter((item) => shopTab === "all" || matchesTab(item, shopTab))
    .sort((a, b) => {
      const ai = SHOP_ORDER.indexOf(a.id);
      const bi = SHOP_ORDER.indexOf(b.id);
      return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi) || a.priceCoins - b.priceCoins;
    });

  const handleEquip = async () => {
    if (!studentId || !selectedItem || busyId) return;
    if (!selectedOwned) {
      if (profile && profile.coinsBalance < selectedItem.priceCoins) {
        const missing = selectedItem.priceCoins - profile.coinsBalance;
        pushRewardToast({ title: "Пока не хватает монет", description: `Для покупки «${selectedItem.title}» не хватает ${formatNumber(missing)} монет. Монеты начисляются за уроки и победы над боссами.`, tone: "info" });
        return;
      }
      setBusyId(selectedItem.id);
      try {
        await purchaseItem(studentId, selectedItem.id, "student");
        await equipItem(studentId, selectedItem.id);
        pushRewardToast({ title: "Покупка и экипировка!", description: `${selectedItem.title} — уже в твоём образе.`, tone: "reward" });
      } catch (error) {
        pushRewardToast({ title: "Не удалось купить предмет", description: error instanceof Error ? error.message : "Неизвестная ошибка", tone: "error" });
      } finally {
        setBusyId(null);
      }
      return;
    }
    setBusyId(selectedItem.id);
    try {
      if (selectedOwned.inventory.equipped) {
        await unequipItem(studentId, selectedItem.id);
        pushRewardToast({ title: "Предмет снят", description: `${selectedItem.title} больше не экипирован.`, tone: "info" });
      } else {
        await equipItem(studentId, selectedItem.id);
        pushRewardToast({ title: "Новый образ!", description: `${selectedItem.title} — предмет экипирован.`, tone: "reward" });
      }
    } catch (error) {
      pushRewardToast({ title: "Не удалось изменить экипировку", description: error instanceof Error ? error.message : "Неизвестная ошибка", tone: "error" });
    } finally {
      setBusyId(null);
    }
  };

  const handleBuy = async (item: CharacterItem) => {
    if (!studentId || busyId || ownedIds.has(item.id)) return;
    if (profile && profile.coinsBalance < item.priceCoins) {
      pushRewardToast({ title: "Пока не хватает монет", description: `Для покупки «${item.title}» не хватает ${formatNumber(item.priceCoins - profile.coinsBalance)} монет. Загляни за наградами после уроков!`, tone: "info" });
      return;
    }
    setBusyId(item.id);
    try {
      await purchaseItem(studentId, item.id, "student");
      pushRewardToast({ title: "Покупка совершена!", description: `${item.title} уже в твоём инвентаре.`, tone: "reward" });
    } catch (error) {
      pushRewardToast({ title: "Не удалось купить предмет", description: error instanceof Error ? error.message : "Неизвестная ошибка", tone: "error" });
    } finally {
      setBusyId(null);
    }
  };

  const dockSlots = [
    { key: "crown", icon: "👑", itemId: "item_accessory_crown" },
    { key: "headphones", icon: "🎧", itemId: "item_accessory_headphones" },
    { key: "hoodie", icon: "🧥", itemId: "item_avatar_hoodie" },
    { key: "sword", icon: "🗡️", itemId: "item_accessory_sword" },
    { key: "background", icon: "🏔️", itemId: "item_bg_dawn" },
  ];

  return (
    <div className="character-page">
      <section className="char-achievements">
        <header className="char-section-head char-achievements__head">
          <span className="char-laurel" aria-hidden="true">🏆</span>
          <div>
            <h1>Достижения</h1>
            <p>Твои вехи в обучении. Собирай их все!</p>
          </div>
        </header>
        <h2 className="sr-only">Список достижений</h2>
        <div className="char-achievements__list">
          {[...(achievements ?? [])].sort((a, b) => ACH_ORDER.indexOf(a.achievement.code) - ACH_ORDER.indexOf(b.achievement.code)).map((state) => {
            const style = ACH_STYLE[state.achievement.code] ?? { img: "/game/ach-book.png", description: state.achievement.description, coins: state.achievement.rewardCoins };
            const unlocked = Boolean(state.studentAchievement);
            return (
              <article className={`char-ach-card${unlocked ? " unlocked" : " locked"}`} key={state.achievement.id}>
                <img src={style.img} alt="" className="char-ach-card__icon" />
                <div className="char-ach-card__body">
                  <h3>{state.achievement.title}</h3>
                  <p>{style.description}</p>
                  <span className="char-ach-card__coins"><img src="/game/coins-sm.png" alt="" /> +{formatNumber(style.coins)}</span>
                </div>
                <span className={`char-ach-card__state${unlocked ? " done" : ""}`}>
                  <GameIcon name={unlocked ? "check" : "lock"} size={16} stroke={2.5} />
                </span>
              </article>
            );
          })}
        </div>
      </section>

      <section className="char-center">
        <Link
          to="/student/achievements"
          className="char-wallet"
          aria-label={`Баланс монет: ${formatNumber(profile?.coinsBalance ?? 0)}`}
        >
          <span className="coin-orb" aria-hidden="true">★</span>
          <strong>{formatNumber(profile?.coinsBalance ?? 0)}</strong>
          <span className="char-wallet__plus"><GameIcon name="plus" size={16} /></span>
        </Link>
        <div className="char-level">
          <span>Уровень</span>
          <strong>{profile?.level ?? 1}</strong>
          <div className="char-level__laurels" aria-hidden="true">🌿</div>
        </div>
        <div className="char-stage">
          <div className="char-stage__halo" aria-hidden="true" />
          <img src="/game/character-hero.png" alt="Персонаж ученика" className="char-stage__figure" />
          <div className="char-dock">
            {dockSlots.map((slot) => {
              const isEquipped = equippedIds.has(slot.itemId);
              return (
                <span key={slot.key} className={`char-dock__slot${isEquipped ? " equipped" : ""}`} title={slot.key}>
                  {slot.icon}
                  {isEquipped && <i><GameIcon name="check" size={11} stroke={3} /></i>}
                </span>
              );
            })}
          </div>
          <div className="char-equip-row">
            <button type="button" className="char-equip-btn" onClick={handleEquip} disabled={Boolean(busyId) || !selectedItem}>
              <GameIcon name={!selectedOwned || selectedOwned.inventory.equipped ? "bag" : "check"} size={22} stroke={2.5} />
              <span>{busyId === selectedItem?.id ? "Сохраняем…" : selectedOwned?.inventory.equipped ? "Снять" : selectedOwned ? "Экипировать" : "Купить и примерить"}</span>
            </button>
            <button type="button" className="char-tune-btn" aria-label="Перейти к аксессуарам" title="Аксессуары" onClick={() => { setInvTab("accessory"); requestAnimationFrame(() => document.getElementById("char-inventory")?.scrollIntoView({ behavior: "smooth", block: "start" })); }}>
              <GameIcon name="settings" size={22} />
            </button>
          </div>
        </div>
        <div className="char-profile-line">
          <strong>{profile?.displayName ?? "Ученик"}</strong>
          <span>{profile?.characterClass ?? "Исследователь"} · {formatNumber(profile?.xp ?? 0)} XP</span>
        </div>
      </section>

      <section className="char-inventory glass" id="char-inventory">
        <header className="char-section-head">
          <span className="char-bag-icon" aria-hidden="true"><GameIcon name="bag" size={28} /></span>
          <div>
            <h2>Инвентарь</h2>
            <p>Твои коллекционные предметы</p>
          </div>
        </header>
        <div className="char-tabs" role="tablist" aria-label="Категории инвентаря">
          {INV_TABS.map((tab) => (
            <button key={tab.id} type="button" role="tab" id={`inv-tab-${tab.id}`} aria-controls={`inv-panel-${tab.id}`} aria-selected={invTab === tab.id} tabIndex={invTab === tab.id ? 0 : -1} className={invTab === tab.id ? "active" : ""} onKeyDown={(event) => handleTabKeys(event, INV_TAB_IDS, invTab, (id) => { setInvTab(id); setSelectedItemId(null); })} onClick={() => { setInvTab(tab.id); setSelectedItemId(null); }}>
              {tab.label}
            </button>
          ))}
        </div>
        <div className="inv-grid" id={`inv-panel-${invTab}`} role="tabpanel" aria-labelledby={`inv-tab-${invTab}`}>
          {tabItems.map((item) => {
            const isOwned = ownedIds.has(item.id);
            const isEquipped = equippedIds.has(item.id);
            const isSelected = activeSelectedId === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`inv-tile${isSelected ? " selected" : ""}${isOwned ? " owned" : " unowned"}${isEquipped ? " equipped" : ""}`}
                onClick={() => setSelectedItemId(item.id)}
                title={item.title}
                aria-label={`${item.title}${isOwned ? isEquipped ? " — экипировано" : " — в инвентаре" : " — не куплено"}`}
              >
                <span className="inv-tile__glyph">{item.icon}</span>
                {isEquipped && <span className="inv-tile__check"><GameIcon name="check" size={13} stroke={3} /></span>}
                {!isOwned && <span className="inv-tile__lock"><GameIcon name="lock" size={15} /></span>}
                <small>{item.title}</small>
              </button>
            );
          })}
        </div>
        <div className="inv-selected-note">
          <span className="inv-selected-note__glyph">{selectedItem?.icon ?? "✨"}</span>
          <div>
            <strong>{selectedItem?.title ?? "Выбери предмет"}</strong>
            <small>{selectedItem ? selectedOwned ? selectedOwned.inventory.equipped ? "Экипировано" : "Нажми «Экипировать», чтобы применить" : `Цена: ${formatNumber(selectedItem.priceCoins)} монет` : "Предметы появятся после покупки"}</small>
          </div>
        </div>
      </section>

      <section className="char-shop glass">
        <header className="char-section-head">
          <span className="char-cart-icon" aria-hidden="true"><GameIcon name="bag" size={27} /></span>
          <div>
            <h2>Магазин</h2>
            <p>Новые образы и редкие предметы</p>
          </div>
        </header>
        <div className="char-tabs char-tabs--shop" role="tablist" aria-label="Категории магазина">
          <button type="button" role="tab" id="shop-tab-all" aria-controls="shop-panel" aria-selected={shopTab === "all"} tabIndex={shopTab === "all" ? 0 : -1} className={shopTab === "all" ? "active" : ""} onKeyDown={(event) => handleTabKeys(event, SHOP_TAB_IDS, shopTab, setShopTab)} onClick={() => setShopTab("all")}>Все</button>
          {INV_TABS.map((tab) => (
            <button key={tab.id} type="button" role="tab" id={`shop-tab-${tab.id}`} aria-controls="shop-panel" aria-selected={shopTab === tab.id} tabIndex={shopTab === tab.id ? 0 : -1} className={shopTab === tab.id ? "active" : ""} onKeyDown={(event) => handleTabKeys(event, SHOP_TAB_IDS, shopTab, setShopTab)} onClick={() => setShopTab(tab.id)}>{tab.label}</button>
          ))}
        </div>
        <div className="shop-list" id="shop-panel" role="tabpanel" aria-labelledby={`shop-tab-${shopTab}`}>
          {shopItems.map((item) => {
            const isOwned = ownedIds.has(item.id);
            const meta = SHOP_META[item.id] ?? { rarity: item.slot === "frame" ? "Рамка аватара" : item.slot === "background" ? "Фон профиля" : item.slot === "badge" ? "Значок" : "Аксессуар", gradient: "violet" };
            return (
              <article className={`shop-card${isOwned ? " owned" : ""}`} key={item.id}>
                <span className={`shop-card__art shop-card__art--${meta.gradient}`}>{item.icon}</span>
                <div className="shop-card__body">
                  <h3>{item.title}</h3>
                  <small>{meta.rarity}</small>
                  <div className="shop-card__bottom">
                    <span className="shop-card__price"><img src="/game/coins-sm.png" alt="" /> <b>{formatNumber(item.priceCoins)}</b></span>
                    <button
                      type="button"
                      className={`shop-card__buy${isOwned ? " owned" : ""}`}
                      disabled={isOwned || busyId === item.id}
                      onClick={() => handleBuy(item)}
                    >
                      {isOwned ? "Куплено" : busyId === item.id ? "Покупаем…" : "Купить"}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
        <div className="char-balance-line">
          <span>Твой баланс</span>
          <strong><img src="/game/coins-sm.png" alt="" /> {formatNumber(profile?.coinsBalance ?? 0)} монет</strong>
        </div>
      </section>
    </div>
  );
}
