import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useLocation } from "react-router-dom";
import { Alert, Button, Card, Spinner, StateMessage } from "../../../shared/design";
import { cloudApi, cloudErrorMessage, type CloudBossList, type CloudBossResult, type CloudInventoryEntry, type CloudMyBoss, type CloudMyShop, type CloudRewardBalance, type CloudShopItem, type CloudShopSlot, type CloudStudent } from "../api/client";
import { CloudGate, useCloudSession } from "./CloudWorkspace";
import { StudentAvatarArt, StudentPixelArt } from "./StudentPixelArt";
import "./cloudBossShop.css";

const uid = () => crypto.randomUUID();
// Ключ покупки хранится в sessionStorage до подтверждения: после перезагрузки вкладки повтор уходит с тем же ключом.
const PENDING_PURCHASE_PREFIX = "tf-student-pending-purchases:";
type PendingPurchase = { key: string; priceCoins: number };
function loadPendingPurchases(userId: string): Record<string, PendingPurchase> {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(PENDING_PURCHASE_PREFIX + userId) ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result: Record<string, PendingPurchase> = {};
    for (const [itemKey, value] of Object.entries(parsed as Record<string, unknown>)) {
      const entry = value as Partial<PendingPurchase> | null;
      if (entry && typeof entry.key === "string" && entry.key.length > 0 && typeof entry.priceCoins === "number" && Number.isFinite(entry.priceCoins)) result[itemKey] = { key: entry.key, priceCoins: entry.priceCoins };
    }
    return result;
  } catch { return {}; }
}
function savePendingPurchases(userId: string, pending: Record<string, PendingPurchase>) {
  try {
    if (Object.keys(pending).length === 0) sessionStorage.removeItem(PENDING_PURCHASE_PREFIX + userId);
    else sessionStorage.setItem(PENDING_PURCHASE_PREFIX + userId, JSON.stringify(pending));
  } catch { /* Хранилище недоступно: ключ останется в памяти до конца сессии вкладки. */ }
}
const fmt = (iso: string) => new Date(iso).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" });
const slotName: Record<CloudShopSlot, string> = { avatar: "Аватар", frame: "Рамка", background: "Фон", badge: "Значок", accessory: "Аксессуар" };
const statusName: Record<string, string> = { locked: "Закрыт", available: "Доступен", in_progress: "В процессе", completed: "Пройден" };
const resultName: Record<CloudBossResult, string> = { failed: "Не пройден", passed: "Пройден", passed_with_bonus: "Пройден с бонусом" };
const SLOTS: CloudShopSlot[] = ["avatar", "frame", "background", "badge", "accessory"];

function Head({ eyebrow, title, lead }: { eyebrow: string; title: string; lead: string }) {
  return <div className="tf-page-head tf-shop-head"><div><p className="tf-page-eyebrow">{eyebrow}</p><h1 className="tf-page-title">{title}</h1><p className="tf-page-lead">{lead}</p></div></div>;
}
function Coins({ b }: { b: CloudRewardBalance }) {
  return <div className="tf-shop-balance" aria-label="Игровой баланс"><div><span>Монеты</span><strong data-testid="shop-coins">{b.coins}</strong></div><div><span>Опыт</span><strong>{b.xp} XP</strong></div><div><span>Уровень</span><strong>{b.level}</strong></div></div>;
}

function TeacherBossShop() {
  const [students, setStudents] = useState<CloudStudent[]>([]);
  const [studentId, setStudentId] = useState("");
  const [data, setData] = useState<CloudBossList | null>(null);
  const [items, setItems] = useState<CloudShopItem[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [active, setActive] = useState<Record<string, boolean>>({});
  const [newKey, setNewKey] = useState(""); const [newTitle, setNewTitle] = useState(""); const [newSlot, setNewSlot] = useState<CloudShopSlot>("badge"); const [newPrice, setNewPrice] = useState("100"); const [newIcon, setNewIcon] = useState("✨");

  const loadCatalog = useCallback(async () => {
    try { const r = await cloudApi.listShopItems(); setItems(r.items); setError(null); }
    catch (e) { setError(cloudErrorMessage(e, "Не удалось загрузить каталог магазина")); }
  }, []);
  useEffect(() => { void cloudApi.listStudents({}).then(r => setStudents(r.items)).catch(e => setError(cloudErrorMessage(e, "Не удалось загрузить учеников"))); void loadCatalog(); }, [loadCatalog]);
  const loadBosses = useCallback(async (sid = studentId) => {
    if (!sid) return;
    try { setData(await cloudApi.listBosses(sid)); setError(null); }
    catch (e) { setError(cloudErrorMessage(e, "Не удалось загрузить контрольные ученика")); }
  }, [studentId]);
  useEffect(() => { if (studentId) void loadBosses(); }, [studentId, loadBosses]);

  const record = async (nodeId: string, result: CloudBossResult) => {
    if (busy) return;
    setBusy(`boss-${nodeId}-${result}`); setError(null); setNotice(null);
    try {
      const r = await cloudApi.recordBossResult(studentId, nodeId, result, uid());
      const reward = r.baseReward ? `; начислено ${r.baseReward.transactions.filter(t => t.rewardKind === "coins").reduce((a, t) => a + t.amount, 0)} монет и ${r.baseReward.transactions.filter(t => t.rewardKind === "xp").reduce((a, t) => a + t.amount, 0)} XP` : "";
      setNotice(`Результат «${resultName[result]}» сохранён. Попытка №${r.attempts}.${reward}${r.newlyUnlocked.length ? ` Достижения: ${r.newlyUnlocked.map(x => x.title).join(", ")}.` : ""}`);
      await loadBosses();
    } catch (e) { setError(cloudErrorMessage(e, "Результат босса не сохранён. Проверьте лимит, статус узла и повторите.")); await loadBosses(); }
    finally { setBusy(null); }
  };
  const saveItem = async (item: CloudShopItem) => {
    if (busy) return;
    const price = Number(prices[item.key] ?? item.priceCoins);
    setBusy(`item-${item.key}`); setError(null); setNotice(null);
    try {
      await cloudApi.updateShopItem(item.key, { expectedRevision: item.revision, priceCoins: price, isActive: active[item.key] ?? item.isActive }, uid());
      setPrices(p => { const n = { ...p }; delete n[item.key]; return n; }); setActive(a => { const n = { ...a }; delete n[item.key]; return n; });
      setNotice(`Предмет «${item.title}» сохранён в каталоге. Цена и доступность действуют со следующей покупки; уже выданные вещи не списываются.`);
      await loadCatalog();
    } catch (e) { setError(cloudErrorMessage(e, "Каталог не сохранён. Возможно, предмет уже изменён в другом окне.")); await loadCatalog(); }
    finally { setBusy(null); }
  };
  const createItem = async (event: FormEvent) => {
    event.preventDefault(); if (busy) return;
    setBusy("create-item"); setError(null); setNotice(null);
    try {
      await cloudApi.createShopItem({ key: newKey.trim(), title: newTitle.trim(), description: "", slot: newSlot, priceCoins: Number(newPrice), icon: newIcon.trim() || "✨" }, uid());
      setNewKey(""); setNewTitle(""); setNewPrice("100"); setNotice("Новый предмет добавлен в каталог преподавателя."); await loadCatalog();
    } catch (e) { setError(cloudErrorMessage(e, "Предмет не создан. Ключ должен быть латиницей в нижнем регистре, например item_badge_sun.")); }
    finally { setBusy(null); }
  };

  return <div className="tf-shell-content tf-shop">
    <Head eyebrow="Игровой прогресс" title="Босс и магазин" lead="Результаты контрольных и настройки собственного каталога косметики. Монеты и XP — только игровые валюты, не связанные с оплатами." />
    {error && <Alert tone="danger" title="Операция не выполнена">{error}</Alert>}
    {notice && <Alert tone="success" title="Сохранено на сервере">{notice}</Alert>}
    <Card>
      <h2>Результаты контрольных-боссов</h2>
      <label className="tf-shop-label" htmlFor="boss-student">Ученик</label>
      <select id="boss-student" className="tf-input" value={studentId} onChange={e => { setStudentId(e.target.value); setData(null); setNotice(null); }}>
        <option value="">Выберите ученика</option>{students.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      {!studentId && <p className="tf-shop-note">Выберите ученика, чтобы увидеть назначенный курс, попытки и лимит.</p>}
      {data && !data.course && <StateMessage title="Курс ещё не назначен" description={data.note ?? "Назначьте курс в разделе «Курсы»."} />}
      {data?.course && <>
        <p className="tf-shop-note">Курс: <strong>{data.course.title}</strong>{data.course.is_active === false ? " · снят с публикации" : ""}. Важно: результат вносит преподаватель; ученик видит только свою историю попыток и не может сам подтвердить победу.</p>
        {data.bosses.length === 0 && <StateMessage title="В курсе нет контрольных-боссов" description="Добавьте узел типа «bосс» и его условия в разделе «Курсы»." />}
        <div className="tf-shop-cards">{data.bosses.map(b => <article key={b.nodeId} className="tf-shop-boss" data-testid={`boss-row-${b.nodeId}`} data-status={b.status}>
          <div className="tf-shop-boss__head"><div><h3>{b.title}</h3><span className={`tf-shop-badge is-${b.status}`}>{statusName[b.status]}</span></div><small className="tf-shop-note">Попыток: {b.attemptsUsed}{b.attemptsRemaining === null ? " · без лимита" : ` · осталось ${b.attemptsRemaining}`}</small></div>
          <p className="tf-shop-note">Награды по умолчанию: за прохождение — {b.bossConfig.reward?.low ?? b.courseRewardConfig?.boss.low} монет / {b.bossConfig.xp?.low ?? b.courseRewardConfig?.xp.boss.low} XP; с бонусом — стандарт {b.bossConfig.reward?.standard ?? b.courseRewardConfig?.boss.standard} + бонус до {b.bossConfig.reward?.high ?? b.courseRewardConfig?.boss.high} монет и до {b.bossConfig.xp?.high ?? b.courseRewardConfig?.xp.boss.high} XP. Лимит попыток задаётся в условиях узла курса.</p>
          <div className="tf-shop-actions">
            <Button size="sm" variant="ghost" disabled={!!busy || b.status === "completed"} onClick={() => void record(b.nodeId, "failed")}>{busy === `boss-${b.nodeId}-failed` ? "Сохраняем…" : "Не пройдена"}</Button>
            <Button size="sm" disabled={!!busy || b.status === "completed"} onClick={() => void record(b.nodeId, "passed")}>{busy === `boss-${b.nodeId}-passed` ? "Сохраняем…" : "Пройдена"}</Button>
            <Button size="sm" disabled={!!busy || b.status === "completed"} onClick={() => void record(b.nodeId, "passed_with_bonus")}>{busy === `boss-${b.nodeId}-passed_with_bonus` ? "Сохраняем…" : "Пройдена с бонусом"}</Button>
          </div>
        </article>)}</div>
      </>}
    </Card>
    <Card>
      <h2>Каталог магазина</h2>
      <p className="tf-shop-note">Цену и доступность меняете только вы. Новые цены и снятые с продажи предметы не затрагивают уже купленные вещи; зарезервированные монеты, долги и рубли магазин не использует.</p>
      <div className="tf-shop-cards">{items.map(it => <article key={it.key} className={`tf-shop-item${it.isActive ? "" : " is-hidden"}`} data-testid={`catalog-item-${it.key}`}>
        <div className="tf-shop-item__title"><span aria-hidden="true">{it.icon}</span><div><h3>{it.title}</h3><small>{slotName[it.slot]} · {it.code} · ревизия {it.revision}</small></div></div>
        <p className="tf-shop-note">{it.description || "Без описания"}</p>
        <div className="tf-shop-item__edit">
          <div><label htmlFor={`price-${it.key}`}>Цена, монет</label><input id={`price-${it.key}`} type="number" min={0} max={1000000} step={1} className="tf-input" value={prices[it.key] ?? String(it.priceCoins)} onChange={e => setPrices(p => ({ ...p, [it.key]: e.target.value }))} /></div>
          <label className="tf-shop-check"><input type="checkbox" checked={active[it.key] ?? it.isActive} onChange={e => setActive(a => ({ ...a, [it.key]: e.target.checked }))} /> В продаже</label>
          <Button size="sm" disabled={!!busy} onClick={() => void saveItem(it)}>{busy === `item-${it.key}` ? "Сохраняем…" : "Сохранить предмет"}</Button>
        </div>
      </article>)}</div>
    </Card>
    <Card>
      <h2>Новый предмет</h2>
      <form className="tf-shop-create" onSubmit={createItem}>
        <div><label htmlFor="item-key">Ключ</label><input id="item-key" className="tf-input" required maxLength={60} pattern="[a-z][a-z0-9_]{1,60}" placeholder="item_badge_sun" value={newKey} onChange={e => setNewKey(e.target.value)} /></div>
        <div><label htmlFor="item-title">Название</label><input id="item-title" className="tf-input" required maxLength={200} value={newTitle} onChange={e => setNewTitle(e.target.value)} /></div>
        <div><label htmlFor="item-slot">Слот</label><select id="item-slot" className="tf-input" value={newSlot} onChange={e => setNewSlot(e.target.value as CloudShopSlot)}>{SLOTS.map(s => <option key={s} value={s}>{slotName[s]}</option>)}</select></div>
        <div><label htmlFor="item-price">Цена, монет</label><input id="item-price" type="number" required min={0} max={1000000} step={1} className="tf-input" value={newPrice} onChange={e => setNewPrice(e.target.value)} /></div>
        <div><label htmlFor="item-icon">Значок</label><input id="item-icon" className="tf-input" maxLength={16} value={newIcon} onChange={e => setNewIcon(e.target.value)} /></div>
        <Button type="submit" disabled={!!busy}>{busy === "create-item" ? "Создаём…" : "Добавить предмет"}</Button>
      </form>
    </Card>
  </div>;
}

function Hero({ shop, preview }: { shop: CloudMyShop; preview: CloudShopItem | null }) {
  const get = (slot: CloudShopSlot) => preview?.slot === slot ? preview : shop.equipped.find(e => e.item.slot === slot)?.item;
  const avatar = get("avatar"), frame = get("frame"), background = get("background"), badge = get("badge"), accessory = get("accessory");
  const composed: CloudInventoryEntry[] = preview
    ? [...shop.equipped.filter(entry => entry.item.slot !== preview.slot), { item: preview, equipped: false, purchasedAt: "", pricePaidCoins: 0 }]
    : shop.equipped;
  const layers = ([["avatar", avatar], ["background", background], ["frame", frame], ["badge", badge], ["accessory", accessory]] as const).filter(entry => entry[1]);
  return <div className={`tf-shop-hero${background ? " has-background" : ""}`} data-testid="hero-card">
    <div className="tf-shop-hero__avatar" data-testid="hero-avatar"><StudentAvatarArt equipped={composed} /></div>
    <div><h2>Мой персонаж</h2>{preview && <p><strong>Примерка: {preview.title}.</strong> Покупка и экипировка пока не выполнены.</p>}
      <ul className="tf-shop-layers" aria-label="Слои образа">{layers.map(([slot, entry]) => <li key={slot} data-slot={slot} className={preview?.slot === slot ? "is-preview" : undefined}><small>{slotName[slot]}</small><strong>{entry!.title}</strong></li>)}</ul>
      {!layers.length && <p>Выбери предмет в каталоге, чтобы примерить его.</p>}
    </div>
  </div>;
}
function StudentBossShop() {
  const location = useLocation();
  const [shop, setShop] = useState<CloudMyShop | null>(null);
  const [bosses, setBosses] = useState<{ course: { id: string; title: string } | null; bosses: CloudMyBoss[]; note?: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null); const [error, setError] = useState<string | null>(null); const [notice, setNotice] = useState<string | null>(null);
  const [preview, setPreview] = useState<CloudShopItem | null>(null);
  const { user } = useCloudSession();
  const pendingKeys = useRef<Record<string, PendingPurchase>>(loadPendingPurchases(user.id));
  useEffect(() => { pendingKeys.current = loadPendingPurchases(user.id); }, [user.id]);
  const busyRef = useRef(false);
  const load = useCallback(async () => {
    const [shopResult, bossResult] = await Promise.allSettled([cloudApi.myShop(), cloudApi.myBosses()]);
    if (shopResult.status === "fulfilled") {
      const next = shopResult.value;
      const pending = pendingKeys.current;
      let changed = false;
      for (const itemKey of Object.keys(pending)) if (next.inventory.some((entry) => entry.item.key === itemKey)) { delete pending[itemKey]; changed = true; }
      if (changed) savePendingPurchases(user.id, pending);
      setShop(next);
    }
    if (bossResult.status === "fulfilled") setBosses(bossResult.value);
    setError(shopResult.status === "rejected" ? cloudErrorMessage(shopResult.reason, "Не удалось загрузить инвентарь") : bossResult.status === "rejected" ? cloudErrorMessage(bossResult.reason, "Не удалось загрузить контрольные") : null);
  }, [user.id]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (!bosses || !location.hash) return; try { const id = decodeURIComponent(location.hash.slice(1)); if (id.startsWith("boss-")) document.getElementById(id)?.scrollIntoView({ block: "start" }); } catch { /* Некорректный фрагмент ссылки не должен закрывать инвентарь. */ } }, [bosses, location.hash]);
  const buy = async (item: CloudShopItem) => {
    if (busyRef.current || !shop || !item.isActive || shop.inventory.some(entry => entry.item.key === item.key)) return;
    if (!window.confirm(`Купить «${item.title}» за ${item.priceCoins} монет? После покупки останется ${Math.max(0, shop.balance.coins - item.priceCoins)}.`)) return;
    busyRef.current = true; setBusy(`buy-${item.key}`); setError(null); setNotice(null);
    const stored = pendingKeys.current[item.key];
    const key = stored && stored.priceCoins === item.priceCoins ? stored.key : uid();
    pendingKeys.current[item.key] = { key, priceCoins: item.priceCoins }; savePendingPurchases(user.id, pendingKeys.current);
    try { const r = await cloudApi.purchaseShopItem(item.key, key); delete pendingKeys.current[item.key]; savePendingPurchases(user.id, pendingKeys.current); setShop({ ...shop, balance: r.balance }); setNotice(r.replayed ? `Покупка уже подтверждена ранее: «${item.title}» ${r.entry.equipped ? "на герое" : "в инвентаре"}.` : r.entry.equipped ? `Покупка подтверждена: «${item.title}» надет на героя.` : `Покупка подтверждена: «${item.title}» в инвентаре. Его можно надеть отдельно.`); await load(); window.dispatchEvent(new Event("tf-student-data-changed")); }
    catch (e) { const latest = await cloudApi.myShop().catch(() => null); if (latest) { setShop(latest); if (latest.inventory.some(entry => entry.item.key === item.key)) { delete pendingKeys.current[item.key]; savePendingPurchases(user.id, pendingKeys.current); setNotice(`«${item.title}» уже в коллекции.`); } else setError(cloudErrorMessage(e, "Покупка не подтверждена. Повтори попытку после проверки баланса.")); } else setError("Не удалось проверить покупку. Повтори попытку позже."); }
    finally { busyRef.current = false; setBusy(null); }
  };
  const toggle = async (entry: CloudInventoryEntry, next: boolean) => {
    if (busyRef.current) return; busyRef.current = true; setBusy(`equip-${entry.item.key}`); setError(null); setNotice(null);
    try { const r = await cloudApi.setShopEquipped(entry.item.key, next); setNotice(next ? `«${entry.item.title}» надет. В одном слоте остаётся только одна вещь.` : `«${entry.item.title}» снят; слот свободен.`); setShop({ ...shop!, inventory: r.inventory, equipped: r.equipped }); window.dispatchEvent(new Event("tf-student-data-changed")); }
    catch (e) { setError(cloudErrorMessage(e, "Не удалось изменить экипировку. Обновите магазин.")); }
    finally { busyRef.current = false; setBusy(null); }
  };
  if (!shop && !error) return <div className="tf-shell-content tf-shop"><Spinner /></div>;
  if (!shop) return <div className="tf-shell-content tf-shop"><Head eyebrow="Мой герой" title="Инвентарь" lead="Игровые покупки за монеты и результаты контрольных." />{error && <Alert tone="danger" title="Не удалось загрузить">{error}</Alert>}<Button onClick={() => void load()}>Повторить</Button></div>;
  const inv = (key: string) => shop.inventory.find(e => e.item.key === key);
  return <div className="tf-shell-content tf-shop">
    <Head eyebrow="Мой герой" title="Инвентарь" lead="Примеряй предметы, выбирай экипировку и смотри результаты контрольных." />
    {error && <Alert tone="danger" title="Не удалось выполнить">{error}</Alert>}
    {notice && <Alert tone="success" title="Сохранено на сервере">{notice}</Alert>}
    <Card><div className="tf-shop-title"><h2>Мой игровой баланс</h2><Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void load()}>Обновить</Button></div><Coins b={shop.balance} /><Hero shop={shop} preview={preview} />{preview && <Button size="sm" variant="ghost" onClick={() => setPreview(null)}>Отменить примерку</Button>}</Card>
    <Card><h2>Мои вещи</h2>{shop.inventory.length === 0 ? <p className="tf-shop-note">Инвентарь пуст. Выберите предмет в каталоге ниже.</p> : <div className="tf-shop-cards">{shop.inventory.map(entry => <article key={entry.item.key} className="tf-shop-item" data-testid={`inventory-${entry.item.key}`}>
      <div className="tf-shop-item__title"><span aria-hidden="true">{entry.item.icon}</span><div><h3>{entry.item.title}</h3><small>{slotName[entry.item.slot]} · куплено за {entry.pricePaidCoins} монет {fmt(entry.purchasedAt)}</small></div>{entry.equipped && <span className="tf-shop-badge is-completed">Надето</span>}{!entry.item.isActive && <span className="tf-shop-badge is-locked">Снято с продажи</span>}</div>
      <div className="tf-shop-actions">{entry.equipped ? <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void toggle(entry, false)}>{`Снять «${entry.item.title}»`}</Button> : <Button size="sm" disabled={!!busy} onClick={() => void toggle(entry, true)}>{`Экипировать «${entry.item.title}»`}</Button>}</div>
    </article>)}</div>}</Card>
    <Card><h2>Каталог косметики</h2>{shop.items.length === 0 ? <StateMessage title="Витрина пуста" description="Преподаватель пока не выставил предметы на продажу." /> : <div className="tf-shop-cards">{shop.items.map(item => { const owned = inv(item.key); return <article key={item.key} className="tf-shop-item" data-testid={`shop-item-${item.key}`}>
      <div className="tf-shop-item__title"><span className="tf-adventure-item-glyph" aria-hidden="true">{slotName[item.slot].slice(0, 1)}</span><div><h3>{item.title}</h3><small>{slotName[item.slot]} · {item.priceCoins === 0 ? "бесплатно" : `${item.priceCoins} монет`}</small></div></div><p className="tf-shop-note">{item.description}</p>
      <div className="tf-shop-actions"><Button size="sm" variant="secondary" disabled={!!busy} onClick={() => setPreview(item)}>Примерить</Button>{owned ? <span className="tf-shop-note">{owned.equipped ? "Надето" : "В коллекции"}</span> : <Button size="sm" disabled={!!busy || shop.balance.coins < item.priceCoins || !item.isActive} title={shop.balance.coins < item.priceCoins ? "Недостаточно монет" : undefined} onClick={() => void buy(item)}>{busy === `buy-${item.key}` ? "Покупаем…" : shop.balance.coins < item.priceCoins ? "Не хватает монет" : `Купить «${item.title}»`}</Button>}</div>
    </article>; })}</div>}</Card>
    <Card><h2>Контрольные-боссы</h2>{!bosses?.course && <StateMessage title="Курс пока не назначен" description={bosses?.note ?? "Когда преподаватель назначит курс, здесь появятся боссы."} />}{bosses?.course && <>
      <p className="tf-shop-note">Курс «{bosses.course.title}». Победу и бонус фиксирует преподаватель; вы видите статус узла, лимит и историю попыток. Награды за победу и достижения начисляются только за победу.</p>
      {bosses.bosses.length === 0 ? <p className="tf-shop-note">В курсе пока нет контрольных.</p> : <div className="tf-shop-cards">{bosses.bosses.map(b => <article id={`boss-${b.nodeId}`} key={b.nodeId} className="tf-shop-boss" data-testid={`my-boss-${b.nodeId}`}>
        <div className="tf-shop-boss__head"><StudentPixelArt name="dragon" /><div><h3>{b.title}</h3><span className={`tf-shop-badge is-${b.status}`}>{statusName[b.status]}</span></div><small className="tf-shop-note">Попыток: {b.attemptsUsed}{b.attemptsRemaining === null ? " · без лимита" : ` · осталось ${b.attemptsRemaining}`}</small></div>
        {b.attempts.length === 0 ? <p className="tf-shop-note">Попыток ещё не было.</p> : <ol className="tf-shop-attempts">{b.attempts.map((a, i) => <li key={i}>{resultName[a.result]}</li>)}</ol>}
      </article>)}</div>}
    </>}</Card>
  </div>;
}

export function CloudBossShopTeacherPage() { return <CloudGate role="teacher"><TeacherBossShop /></CloudGate>; }
export function CloudBossShopStudentPage() { return <CloudGate role="student"><StudentBossShop /></CloudGate>; }
