import type pg from "pg";
import { HttpError } from "../http/httpError.js";
import { withTransaction } from "../db/pool.js";
import { idempotent } from "../schedule/service.js";
import { studentCourseView, defaultRewardSummaryReader } from "../courses/service.js";
import { achievements, awardPair, profileBalance, insertReward } from "../rewards/service.js";
import { DEFAULT_CATALOG } from "./catalog.js";

type Db = pg.Pool | pg.PoolClient;
type User = { id: string; role: string };
const iso = (v: Date | string) => new Date(v).toISOString();
const RESULTS = new Set(["failed", "passed", "passed_with_bonus"]);
const TIERS = ["low", "standard", "high"] as const;
type Tier = typeof TIERS[number];
function teacher(user: User) {
  if (!user || user.role !== "teacher") throw new HttpError(403, "FORBIDDEN", "Teacher access required");
  return user;
}
async function ownStudent(db: Db, teacherId: string, studentId: string) {
  const r = await db.query<{ id: string }>("SELECT id FROM student_profiles WHERE id=$1 AND teacher_id=$2", [studentId, teacherId]);
  if (!r.rows[0]) throw new HttpError(404, "NOT_FOUND", "Ученик не найден");
  return r.rows[0];
}
async function profile(user: User, db: Db) {
  if (!user || user.role !== "student") throw new HttpError(403, "FORBIDDEN", "Student access required");
  const r = await db.query<{ id: string; teacher_id: string; name: string }>("SELECT id,teacher_id,name FROM student_profiles WHERE user_id=$1", [user.id]);
  if (!r.rows[0]) throw new HttpError(404, "NOT_FOUND", "Профиль ученика не найден");
  return r.rows[0];
}
async function ensureCatalog(db: Db, teacherId: string) {
  for (const x of DEFAULT_CATALOG) {
    await db.query(`INSERT INTO character_items(teacher_id,item_key,code,title,description,slot,price_coins,is_active,icon)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(teacher_id,item_key) DO NOTHING`,
      [teacherId, x.key, x.code, x.title, x.description, x.slot, x.priceCoins, x.isActive, x.icon]);
  }
}
function itemDto(r: any) {
  return { key: r.item_key, code: r.code, title: r.title, description: r.description, slot: r.slot, priceCoins: r.price_coins, isActive: r.is_active, icon: r.icon, revision: r.revision, updatedAt: iso(r.updated_at),
    owned: r.owned === undefined ? undefined : r.owned, equipped: r.equipped === undefined ? undefined : r.equipped };
}
const OWNED_SELECT = `SELECT ci.*, (si.student_id IS NOT NULL) AS owned, COALESCE(si.equipped,false) AS equipped
  FROM character_items ci LEFT JOIN student_inventory si ON si.teacher_id=ci.teacher_id AND si.item_key=ci.item_key AND si.student_id=$2
  WHERE ci.teacher_id=$1 AND ci.is_active=true ORDER BY ci.slot,ci.price_coins,ci.title`;

export async function listShopItems(db: Db, user: User) {
  const t = teacher(user);
  await ensureCatalog(db, t.id);
  const r = await db.query("SELECT * FROM character_items WHERE teacher_id=$1 ORDER BY slot,price_coins,title", [t.id]);
  return { items: r.rows.map(itemDto) };
}
export async function createShopItem(pool: pg.Pool, user: User, input: any, key: string | null) {
  const t = teacher(user);
  return withTransaction(pool, async c => {
    await ensureCatalog(c, t.id);
    const r = await idempotent(c, t.id, key, "t13-shop-create", input, async () => {
      const keyName = input.key;
      if (!/^[a-z][a-z0-9_]{1,60}$/.test(keyName)) throw new HttpError(400, "VALIDATION_ERROR", "Некорректный ключ предмета");
      if (await c.query("SELECT 1 FROM character_items WHERE teacher_id=$1 AND item_key=$2", [t.id, keyName]).then(x => x.rows[0])) throw new HttpError(409, "ITEM_EXISTS", "Предмет с таким ключом уже есть");
      const row = (await c.query(`INSERT INTO character_items(teacher_id,item_key,code,title,description,slot,price_coins,is_active,icon)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [t.id, keyName, input.code ?? keyName, input.title.trim(), input.description ?? "", input.slot, input.priceCoins, input.isActive ?? true, input.icon ?? "✨"])).rows[0];
      return { status: 201, body: { item: itemDto(row) } };
    });
    return { ...r, replayed: r.replayed };
  });
}
export async function updateShopItem(pool: pg.Pool, user: User, keyName: string, input: any, key: string | null) {
  const t = teacher(user);
  return withTransaction(pool, async c => {
    await ensureCatalog(c, t.id);
    const r = await idempotent(c, t.id, key, "t13-shop-update", { keyName, ...input }, async () => {
      const old = (await c.query("SELECT * FROM character_items WHERE teacher_id=$1 AND item_key=$2 FOR UPDATE", [t.id, keyName])).rows[0];
      if (!old) throw new HttpError(404, "NOT_FOUND", "Предмет не найден");
      if (old.revision !== input.expectedRevision) throw new HttpError(409, "VERSION_CONFLICT", "Предмет уже изменён; обновите каталог");
      const row = (await c.query(`UPDATE character_items SET title=$3,description=$4,price_coins=$5,is_active=$6,icon=$7,revision=revision+1,updated_at=now()
        WHERE teacher_id=$1 AND item_key=$2 RETURNING *`, [t.id, keyName, (input.title ?? old.title).trim(), input.description ?? old.description, input.priceCoins ?? old.price_coins, input.isActive ?? old.is_active, input.icon ?? old.icon])).rows[0];
      return { status: 200, body: { item: itemDto(row) } };
    });
    return { ...r, replayed: r.replayed };
  });
}

function bossDto(n: any, used: number, allowed: number | null) {
  return { nodeId: n.id, courseId: n.course_id, title: n.title, description: n.description, position: n.position,
    bossConfig: n.boss_config, attemptsUsed: used, attemptsRemaining: allowed === null ? null : Math.max(0, allowed - used) };
}
function attemptDto(r: any) {
  return { id: r.id, studentId: r.student_id, nodeId: r.node_id, result: r.result, createdBy: r.created_by, createdAt: iso(r.created_at) };
}
async function bossState(c: Db, nodeId: string, studentId: string) {
  const node = (await c.query(`SELECT n.*,c.teacher_id,c.is_active,c.reward_config,c.title AS course_title FROM course_nodes n JOIN courses c ON c.id=n.course_id WHERE n.id=$1`, [nodeId])).rows[0];
  if (!node) throw new HttpError(404, "NOT_FOUND", "Узел не найден");
  if (node.kind !== "boss") throw new HttpError(409, "NOT_BOSS", "Этот узел не является контрольной-боссом");
  const assignment = (await c.query("SELECT 1 FROM course_assignments WHERE student_id=$1 AND course_id=$2 AND teacher_id=$3", [studentId, node.course_id, node.teacher_id])).rows[0];
  const usedRows = (await c.query("SELECT result FROM boss_attempts WHERE student_id=$1 AND node_id=$2 ORDER BY created_at DESC,id DESC", [studentId, nodeId])).rows;
  const cfg: any = node.boss_config ?? {};
  const allowed = cfg.attemptsAllowed ?? null;
  return { node, assigned: !!assignment, usedRows, allowed, used: usedRows.length };
}
export async function listBossesTeacher(db: Db, user: User, studentId: string) {
  const t = teacher(user);
  await ownStudent(db, t.id, studentId);
  const assignment = (await db.query("SELECT course_id FROM course_assignments WHERE student_id=$1 AND teacher_id=$2", [studentId, t.id])).rows[0];
  if (!assignment) return { studentId, course: null, bosses: [], note: "Курс ученику ещё не назначен." };
  const course = (await db.query("SELECT id,title,is_active FROM courses WHERE id=$1", [assignment.course_id])).rows[0];
  const rows = (await db.query("SELECT * FROM course_nodes WHERE course_id=$1 AND kind='boss' ORDER BY position,title", [assignment.course_id])).rows;
  const bosses: any[] = [];
  for (const n of rows) {
    const st = await bossState(db, n.id, studentId);
    const view = await studentCourseView(db, studentId, assignment.course_id, defaultRewardSummaryReader, true);
    const v = view.nodes.find(x => x.id === n.id);
    bosses.push({ ...bossDto(n, st.used, st.allowed), status: v?.status ?? "locked", courseRewardConfig: st.node.reward_config });
  }
  return { studentId, course, bosses, assigned: true };
}
export async function getBossTeacher(db: Db, user: User, nodeId: string, studentId: string) {
  const t = teacher(user);
  await ownStudent(db, t.id, studentId);
  const st = await bossState(db, nodeId, studentId);
  if (st.node.teacher_id !== t.id) throw new HttpError(404, "NOT_FOUND", "Узел не найден");
  const view = await studentCourseView(db, studentId, st.node.course_id, defaultRewardSummaryReader, true);
  return { boss: { ...bossDto(st.node, st.used, st.allowed), status: view.nodes.find(x => x.id === nodeId)?.status ?? "locked" }, attempts: st.usedRows.map((x: any) => ({ result: x.result })) };
}
export async function recordBossResult(pool: pg.Pool, user: User, nodeId: string, studentId: string, input: { result: string }, key: string | null) {
  const t = teacher(user);
  if (!RESULTS.has(input.result)) throw new HttpError(400, "VALIDATION_ERROR", "Неизвестный результат контрольной");
  return withTransaction(pool, async c => {
    const r = await idempotent(c, t.id, key, "t13-boss-result", { nodeId, studentId, result: input.result }, async () => {
      await ownStudent(c, t.id, studentId);
      await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`rewards:${studentId}`, ]);
      const st = await bossState(c, nodeId, studentId);
      if (st.node.teacher_id !== t.id) throw new HttpError(404, "NOT_FOUND", "Узел не найден");
      if (!st.assigned) throw new HttpError(409, "COURSE_NOT_ASSIGNED", "Ученику не назначен курс этого босса");
      if (!st.node.is_active) throw new HttpError(409, "COURSE_INACTIVE", "Курс снят с публикации");
      const view = await studentCourseView(c, studentId, st.node.course_id, defaultRewardSummaryReader);
      const nodeView = view.nodes.find(x => x.id === nodeId)!;
      if (nodeView.status === "locked") throw new HttpError(409, "NODE_LOCKED", "Босс ещё заблокирован: не выполнены предыдущие узлы или уровень недостаточен");
      if (nodeView.status === "completed") throw new HttpError(409, "BOSS_ALREADY_DEFEATED", "Босс уже побеждён. Повторный результат не требуется");
      if (st.allowed !== null && st.used >= st.allowed) throw new HttpError(409, "ATTEMPTS_EXHAUSTED", "Лимит попыток исчерпан. Измените условия босса в настройках курса");
      const now = new Date();
      const attempt = (await c.query("INSERT INTO boss_attempts(teacher_id,student_id,node_id,result,created_by) VALUES($1,$2,$3,$4,$5) RETURNING *", [t.id, studentId, nodeId, input.result, t.id])).rows[0];
      const attempts = st.used + 1;
      if (input.result === "failed") {
        await c.query(`INSERT INTO course_node_progress(student_id,node_id,status,started_at) VALUES($1,$2,'in_progress',now())
          ON CONFLICT(student_id,node_id) DO UPDATE SET started_at=COALESCE(course_node_progress.started_at,now()),updated_at=now()`, [studentId, nodeId]);
      } else {
        await c.query(`INSERT INTO course_node_progress(student_id,node_id,status,started_at,completed_at) VALUES($1,$2,'completed',now(),now())
          ON CONFLICT(student_id,node_id) DO UPDATE SET status='completed',started_at=COALESCE(course_node_progress.started_at,now()),completed_at=COALESCE(course_node_progress.completed_at,now()),updated_at=now()`, [studentId, nodeId]);
      }
      let baseReward: any = null, bonusReward: any = null, newly: any[] = [];
      if (input.result !== "failed") {
        const cfg: any = st.node.boss_config ?? {};
        const courseCfg: any = st.node.reward_config ?? {};
        const amount = (group: "reward" | "xp", tier: Tier) => cfg[group]?.[tier] ?? (group === "reward" ? courseCfg?.boss?.[tier] : courseCfg?.xp?.boss?.[tier]);
        const baseTier: Tier = input.result === "passed" ? "low" : "standard";
        const coins = amount("reward", baseTier), xp = amount("xp", baseTier);
        if (!Number.isInteger(coins) || !Number.isInteger(xp) || coins < 0 || xp < 0) throw new HttpError(409, "INVALID_REWARD_CONFIG", "В курсе не настроены награды за босса");
        baseReward = await awardPair(c, t.id, studentId, { source: "boss", sourceId: `${nodeId}:${input.result}:base`, tier: baseTier, coins, xp, reason: `Победа над боссом «${st.node.title}»` });
        if (input.result === "passed_with_bonus") {
          const bonusCoins = Math.max(0, amount("reward", "high")! - amount("reward", "standard")!);
          const bonusXp = Math.max(0, amount("xp", "high")! - amount("xp", "standard")!);
          if (!Number.isInteger(bonusCoins) || !Number.isInteger(bonusXp)) throw new HttpError(409, "INVALID_REWARD_CONFIG", "В курсе не настроены награды за босса");
          bonusReward = await awardPair(c, t.id, studentId, { source: "boss", sourceId: `${nodeId}:bonus`, tier: "high", coins: bonusCoins, xp: bonusXp, reason: `Бонус за победу над боссом «${st.node.title}»` });
        }
        newly = await achievements(c, t.id, studentId);
      }
      const next = (await studentCourseView(c, studentId, st.node.course_id, defaultRewardSummaryReader)).nodes.find(x => x.id === nodeId)!;
      return { status: 201, body: { attempt: attemptDto(attempt), attempts, attemptsRemaining: st.allowed === null ? null : Math.max(0, st.allowed - attempts),
        nodeCompleted: input.result !== "failed", baseReward: baseReward ? { ...baseReward, balance: await profileBalance(c, studentId) } : null,
        bonusReward, newlyUnlocked: newly, balance: await profileBalance(c, studentId), node: next } };
    });
    return { ...r, replayed: r.replayed };
  });
}

export async function getMyBosses(db: Db, user: User) {
  const p = await profile(user, db);
  const assignment = (await db.query("SELECT c.id,c.title FROM course_assignments a JOIN courses c ON c.id=a.course_id WHERE a.student_id=$1 AND a.teacher_id=$2 AND c.is_active=true", [p.id, p.teacher_id])).rows[0];
  if (!assignment) return { course: null, bosses: [], note: "Курс пока не назначен." };
  const view = await studentCourseView(db, p.id, assignment.id, defaultRewardSummaryReader);
  const bosses: any[] = [];
  for (const n of view.nodes.filter(x => x.kind === "boss")) {
    const st = await bossState(db, n.id, p.id);
    bosses.push({ ...bossDto(st.node, st.used, st.allowed), status: n.status, attempts: st.usedRows.map((x: any) => ({ result: x.result })) });
  }
  return { course: { id: assignment.id, title: assignment.title }, bosses };
}
function entryDto(r: any) {
  return { item: itemDto(r), purchasedAt: iso(r.purchased_at), equipped: r.equipped, pricePaidCoins: r.price_paid_coins };
}
async function inventoryRows(db: Db, studentId: string, teacherId: string) {
  return (await db.query(`SELECT si.*,ci.item_key,ci.code,ci.title,ci.description,ci.slot,ci.price_coins,ci.is_active,ci.icon,ci.revision,ci.updated_at
    FROM student_inventory si JOIN character_items ci ON ci.teacher_id=si.teacher_id AND ci.item_key=si.item_key
    WHERE si.student_id=$1 AND si.teacher_id=$2 ORDER BY ci.slot,ci.title`, [studentId, teacherId])).rows;
}
export async function getMyShop(db: Db, user: User) {
  const p = await profile(user, db);
  await ensureCatalog(db, p.teacher_id);
  const items = (await db.query(OWNED_SELECT, [p.teacher_id, p.id])).rows.map(itemDto);
  const inv = (await inventoryRows(db, p.id, p.teacher_id)).map(entryDto);
  return { balance: await profileBalance(db, p.id), items, inventory: inv, equipped: inv.filter((x: any) => x.equipped && x.item.isActive) };
}
export async function purchaseItem(pool: pg.Pool, user: User, itemKey: string, key: string | null) {
  const p = await profile(user, pool);
  return withTransaction(pool, async c => {
    const r = await idempotent(c, user.id, key, "t13-shop-purchase", { itemKey }, async () => {
      await ensureCatalog(c, p.teacher_id);
      await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`rewards:${p.id}`]);
      const item = (await c.query("SELECT * FROM character_items WHERE teacher_id=$1 AND item_key=$2", [p.teacher_id, itemKey])).rows[0];
      if (!item) throw new HttpError(404, "NOT_FOUND", "Косметический предмет не найден");
      if (!item.is_active) throw new HttpError(409, "ITEM_INACTIVE", "Предмет больше не продаётся");
      if ((await c.query("SELECT 1 FROM student_inventory WHERE student_id=$1 AND item_key=$2", [p.id, itemKey])).rows[0]) throw new HttpError(409, "ALREADY_OWNED", "Этот предмет уже есть в инвентаре");
      const b = await profileBalance(c, p.id);
      if (b.coins < item.price_coins) throw new HttpError(409, "INSUFFICIENT_COINS", "Недостаточно монет для покупки");
      if (item.price_coins > 0) {
        await insertReward(c, p.teacher_id, p.id, { source: "manual_adjustment", sourceId: `purchase:${p.id}:${itemKey}`, kind: "coins", amount: -item.price_coins, tier: null,
          reason: `Покупка: ${item.title}`, key: `purchase|${p.id}|${itemKey}|coins`, correctionKind: "manual", actorId: user.id });
      }
      const occupied = (await c.query(`SELECT 1 FROM student_inventory si JOIN character_items ci ON ci.teacher_id=si.teacher_id AND ci.item_key=si.item_key
        WHERE si.student_id=$1 AND si.equipped=true AND ci.slot=$2`, [p.id, item.slot])).rows[0];
      await c.query("INSERT INTO student_inventory(student_id,teacher_id,item_key,equipped,price_paid_coins) VALUES($1,$2,$3,$4,$5)", [p.id, p.teacher_id, itemKey, !occupied, item.price_coins]);
      const inv = (await inventoryRows(c, p.id, p.teacher_id)).find((x: any) => x.item_key === itemKey);
      return { status: 201, body: { entry: entryDto(inv), balance: await profileBalance(c, p.id) } };
    });
    return { ...r, replayed: r.replayed };
  });
}
export async function setEquipped(pool: pg.Pool, user: User, itemKey: string, equipped: boolean) {
  const p = await profile(user, pool);
  return withTransaction(pool, async c => {
    await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`rewards:${p.id}`]);
    const own = (await c.query(`SELECT si.*,ci.slot,ci.is_active FROM student_inventory si JOIN character_items ci ON ci.teacher_id=si.teacher_id AND ci.item_key=si.item_key WHERE si.student_id=$1 AND si.teacher_id=$2 AND si.item_key=$3 FOR UPDATE OF si`, [p.id, p.teacher_id, itemKey])).rows[0];
    if (!own) throw new HttpError(404, "NOT_OWNED", "Предмет ещё не куплен");
    if (equipped) {
      if (!own.is_active) throw new HttpError(409, "ITEM_INACTIVE", "Предмет снят с продажи и недоступен для экипировки");
      await c.query(`UPDATE student_inventory si SET equipped=false FROM character_items ci WHERE ci.teacher_id=si.teacher_id AND ci.item_key=si.item_key AND si.student_id=$1 AND ci.slot=$2`, [p.id, own.slot]);
      await c.query("UPDATE student_inventory SET equipped=true WHERE student_id=$1 AND item_key=$2", [p.id, itemKey]);
    } else {
      await c.query("UPDATE student_inventory SET equipped=false WHERE student_id=$1 AND item_key=$2", [p.id, itemKey]);
    }
    const inv = (await inventoryRows(c, p.id, p.teacher_id));
    const entries = inv.map(entryDto);
    return { entry: entries.find((x: any) => x.item.key === itemKey), inventory: entries, equipped: entries.filter((x: any) => x.equipped) };
  });
}
