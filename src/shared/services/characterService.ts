import {
  type CharacterItem,
  type StudentInventoryItem,
} from "../../entities/learning/model";
import { db } from "../db/appDb";
import { createId } from "../lib/id";
import { applyManualAdjustment } from "./rewardService";
import { CHARACTER_ITEMS } from "./learningCatalog";

async function ensureCatalog() {
  for (const item of CHARACTER_ITEMS) {
    if (!(await db.characterItems.get(item.id))) await db.characterItems.put(item);
  }
}

export async function getCharacterItems(): Promise<CharacterItem[]> {
  await ensureCatalog();
  const all = await db.characterItems.toArray();
  return all
    .filter((item) => item.isActive)
    .sort((a, b) => a.slot.localeCompare(b.slot) || a.priceCoins - b.priceCoins);
}

export async function getStudentInventory(studentId: string): Promise<StudentInventoryItem[]> {
  return db.studentInventoryItems.where("studentId").equals(studentId).toArray();
}

export interface InventoryEntry {
  inventory: StudentInventoryItem;
  item: CharacterItem | null;
}

export async function getInventoryWithItems(studentId: string): Promise<InventoryEntry[]> {
  await ensureCatalog();
  const [inventory, items] = await Promise.all([
    getStudentInventory(studentId),
    db.characterItems.toArray(),
  ]);
  const byId = new Map(items.map((item) => [item.id, item] as const));
  return inventory.map((entry) => ({ inventory: entry, item: byId.get(entry.itemId) ?? null }));
}

/** Возвращает экипированные предметы по слотам; аватар также используется в hero-карточке. */
export async function getEquippedCosmetics(
  studentId: string,
): Promise<Partial<Record<CharacterItem["slot"], CharacterItem>>> {
  const entries = await getInventoryWithItems(studentId);
  const result: Partial<Record<CharacterItem["slot"], CharacterItem>> = {};
  for (const entry of entries) {
    if (entry.inventory.equipped && entry.item?.isActive) {
      result[entry.item.slot] = entry.item;
    }
  }
  return result;
}

/**
 * Атомарная покупка косметики: проверка предмета и баланса, debit в ledger,
 * создание inventory item и экипировка, если слот свободен. Повторная покупка запрещена.
 */
export async function purchaseItem(
  studentId: string,
  itemId: string,
  createdBy = "student",
): Promise<StudentInventoryItem> {
  await ensureCatalog();
  return db.transaction(
    "rw",
    [
      db.studentProfiles,
      db.rewardTransactions,
      db.levelUpEvents,
      db.characterItems,
      db.studentInventoryItems,
    ],
    async () => {
      const item = await db.characterItems.get(itemId);
      if (!item) throw new Error("Косметический предмет не найден.");
      if (!item.isActive) throw new Error("Предмет больше не продается.");
      const profile = await db.studentProfiles.where("studentId").equals(studentId).first();
      if (!profile) throw new Error("Профиль ученика не найден.");
      const existing = await db.studentInventoryItems
        .where("studentId")
        .equals(studentId)
        .filter((entry) => entry.itemId === itemId)
        .first();
      if (existing) throw new Error("Этот предмет уже есть в инвентаре.");
      if (profile.coinsBalance < item.priceCoins) {
        throw new Error("Недостаточно монет для покупки. Попробуйте выбрать другой предмет.");
      }
      if (item.priceCoins > 0) {
        await applyManualAdjustment({
          studentId,
          rewardKind: "coins",
          amount: -item.priceCoins,
          reason: `Покупка: ${item.title}`,
          createdBy,
        });
      }
      const siblings = await db.studentInventoryItems
        .where("studentId")
        .equals(studentId)
        .toArray();
      const items = await db.characterItems.toArray();
      const byId = new Map(items.map((entry) => [entry.id, entry] as const));
      const equippedSameSlot = siblings.filter(
        (entry) => entry.equipped && byId.get(entry.itemId)?.slot === item.slot,
      );
      const nextEquipped = equippedSameSlot.length === 0;
      const inventoryItem: StudentInventoryItem = {
        id: createId(),
        studentId,
        itemId,
        purchasedAt: new Date().toISOString(),
        equipped: nextEquipped,
      };
      await db.studentInventoryItems.add(inventoryItem);
      return inventoryItem;
    },
  );
}

/** Экипирует предмет, снимая equipped у прежнего предмета того же слота. */
export async function equipItem(studentId: string, itemId: string): Promise<StudentInventoryItem> {
  await ensureCatalog();
  return db.transaction("rw", [db.characterItems, db.studentInventoryItems], async () => {
    const item = await db.characterItems.get(itemId);
    if (!item) throw new Error("Косметический предмет не найден.");
    const inventory = await db.studentInventoryItems
      .where("studentId")
      .equals(studentId)
      .toArray();
    const target = inventory.find((entry) => entry.itemId === itemId);
    if (!target) throw new Error("Предмет ещё не куплен.");
    const allItems = await db.characterItems.toArray();
    const slotByItemId = new Map(allItems.map((entry) => [entry.id, entry.slot] as const));
    const toUpdate = inventory.filter(
      (entry) =>
        entry.id !== target.id &&
        entry.equipped &&
        slotByItemId.get(entry.itemId) === item.slot,
    );
    await db.studentInventoryItems.bulkPut(
      toUpdate.map((entry) => ({ ...entry, equipped: false })),
    );
    const updated = { ...target, equipped: true };
    await db.studentInventoryItems.put(updated);
    return updated;
  });
}

export async function unequipItem(studentId: string, itemId: string): Promise<StudentInventoryItem> {
  const inventory = await db.studentInventoryItems
    .where("studentId")
    .equals(studentId)
    .toArray();
  const target = inventory.find((entry) => entry.itemId === itemId);
  if (!target) throw new Error("Предмет не найден в инвентаре.");
  const updated = { ...target, equipped: false };
  await db.studentInventoryItems.put(updated);
  return updated;
}
