// T13: босс-попытки, атомарные награды/покупки, экипировка. Только синтетика; пароль из env.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const BASE = process.env.TUTOR_API_URL ?? "http://127.0.0.1:3001", PASS = process.env.T13_PASSWORD;
assert.ok(PASS && PASS.length >= 12, "T13_PASSWORD is required");
const A = "stage23.teacher.a@example.test", B = "stage23.teacher.b@example.test";
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
async function req(method, path, { cookie, body, key } = {}) {
  const h = {}; if (cookie) h.Cookie = cookie; if (body !== undefined) h["Content-Type"] = "application/json"; if (key !== undefined) h["x-idempotency-key"] = key;
  const r = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let d; try { d = t ? JSON.parse(t) : null; } catch { d = t; }
  const sc = r.headers.getSetCookie?.()[0] ?? r.headers.get("set-cookie");
  return { status: r.status, body: d, cookie: sc ? sc.split(";")[0] : null };
}
async function login(email) { const r = await req("POST", "/api/v1/auth/login", { body: { email, password: PASS } }); eq(r.status, 200, `login ${email}`); return r.cookie; }
const ca = await login(A), cb = await login(B); const sfx = randomUUID().slice(0, 8);
async function student(teacher, name, email) {
  const r = await req("POST", "/api/v1/students", { cookie: teacher, body: { name, contacts: "@t13", defaultHourlyRate: 1000, invitationEmail: email } });
  eq(r.status, 201, `student ${name}`); return r.body;
}
async function join(inv) {
  const token = new URL("http://x" + inv.path).searchParams.get("token");
  const r = await req("POST", "/api/v1/auth/accept-invite", { body: { token, password: `T13-${randomUUID()}-Pass!` } });
  eq(r.status, 200, "accept invite"); return r.cookie;
}
const s1 = await student(ca, "Босс Ученик Альфа", `stage23.a1.${sfx}@example.test`), s2 = await student(ca, "Босс Ученик Бета", `stage23.a2.${sfx}@example.test`), sb = await student(cb, "Босс Чужой Ученик", `stage23.b1.${sfx}@example.test`);
const cs1 = await join(s1.invitation), cs2 = await join(s2.invitation), csb = await join(sb.invitation); const id1 = s1.student.id, id2 = s2.student.id, idb = sb.student.id;
const k = x => `t13-${sfx}-${x}`;

// Доступ и каталог владельца.
eq((await req("GET", "/api/v1/shop/items")).status, 401, "anon shop denied");
eq((await req("GET", "/api/v1/me/shop")).status, 401, "anon student shop denied");
eq((await req("GET", "/api/v1/shop/items", { cookie: cs1 })).status, 403, "student cannot configure shop");
eq((await req("GET", "/api/v1/me/shop", { cookie: ca })).status, 403, "teacher has no student shop");
let r = await req("GET", "/api/v1/shop/items", { cookie: ca }); eq(r.status, 200, "owner sees catalog"); eq(r.body.items.length, 20, "legacy catalog seeded once"); eq(r.body.items.filter(x => x.isActive).length, 20, "all seeded active");
const fox = r.body.items.find(x => x.key === "item_avatar_fox"), owl = r.body.items.find(x => x.key === "item_avatar_owl");
eq(fox.priceCoins, 60, "legacy fox price"); eq(owl.priceCoins, 80, "legacy owl price");
let rb = await req("GET", "/api/v1/shop/items", { cookie: cb }); eq(rb.body.items.length, 20, "other teacher own seeded catalog");
eq((await req("PATCH", `/api/v1/shop/items/${fox.key}`, { cookie: cs1, body: { expectedRevision: fox.revision, priceCoins: 1 } })).status, 403, "student cannot patch price");
eq((await req("PATCH", `/api/v1/shop/items/${fox.key}`, { cookie: cb, body: { expectedRevision: fox.revision, priceCoins: 1 } })).status, 200, "other teacher can patch only own independent catalog copy");
eq((await req("PATCH", `/api/v1/shop/items/${fox.key}`, { cookie: ca, body: { expectedRevision: fox.revision, priceCoins: -1 } })).status, 400, "negative price rejected");
eq((await req("PATCH", `/api/v1/shop/items/${fox.key}`, { cookie: ca, body: { expectedRevision: 999, priceCoins: 40 } })).status, 409, "stale item revision");
r = await req("PATCH", `/api/v1/shop/items/${fox.key}`, { cookie: ca, key: k("fox-price"), body: { expectedRevision: fox.revision, priceCoins: 40 } }); eq(r.status, 200, "owner adjusts price"); eq(r.body.item.priceCoins, 40, "price updated"); const fox2 = r.body.item;
r = await req("PATCH", `/api/v1/shop/items/${fox.key}`, { cookie: ca, key: k("fox-price"), body: { expectedRevision: fox.revision, priceCoins: 40 } }); eq(r.body.replayed, true, "price change replay"); eq(r.body.item.revision, fox2.revision, "no double revision");
r = await req("GET", "/api/v1/shop/items", { cookie: cb }); eq(r.body.items.find(x => x.key === fox.key).priceCoins, 1, "other teacher's own copy changed independently");
r = await req("GET", "/api/v1/shop/items", { cookie: ca }); eq(r.body.items.find(x => x.key === fox.key).priceCoins, 40, "owner A price untouched by other teacher");

// Курс, босс с лимитом и наградами.
r = await req("POST", "/api/v1/courses", { cookie: ca, key: k("course"), body: { title: `T13 Курс ${sfx}` } }); eq(r.status, 201, "course created"); const course = r.body.course;
r = await req("POST", `/api/v1/courses/${course.id}/nodes`, { cookie: ca, key: k("root"), body: { title: "Старт перед боссом", kind: "lesson", position: 1 } }); eq(r.status, 201, "root created"); const root = r.body.node;
const bossCfg = { attemptsAllowed: 2, reward: { low: 100, standard: 120, high: 150 }, xp: { low: 20, standard: 30, high: 45 } };
r = await req("POST", `/api/v1/courses/${course.id}/nodes`, { cookie: ca, key: k("boss"), body: { title: "Босс: пределы", kind: "boss", position: 2, prerequisiteNodeIds: [root.id], bossConfig: bossCfg } }); eq(r.status, 201, "boss created"); const boss = r.body.node; eq(boss.bossConfig.attemptsAllowed, 2, "attempt limit stored");
eq((await req("POST", `/api/v1/courses/${course.id}/nodes`, { cookie: ca, key: k("badboss"), body: { title: "Плохой босс", kind: "boss", position: 3, prerequisiteNodeIds: [root.id], bossConfig: { ...bossCfg, attemptsAllowed: 0 } } })).status, 400, "zero attempts config rejected");
r = await req("GET", `/api/v1/courses/${course.id}`, { cookie: ca }); const rev = r.body.course.revision;
for (const sid of [id1, id2]) { eq((await req("PUT", `/api/v1/courses/${course.id}/students/${sid}`, { cookie: ca, key: k(`assign-${sid}`), body: { expectedRevision: rev } })).status, 200, "assign course"); }
async function completeRoot(cookie, sid) { const r = await req("PUT", `/api/v1/courses/${course.id}/students/${sid}/progress/${root.id}`, { cookie, body: { status: "completed" } }); eq(r.status, 200, "root completed by teacher"); }
await completeRoot(ca, id1); await completeRoot(ca, id2);
eq((await req("GET", `/api/v1/me/boss`, { cookie: cs1 })).body.bosses[0].status, "available", "student sees available boss");
r = await req("GET", `/api/v1/boss/students/${id1}`, { cookie: ca }); eq(r.status, 200, "teacher boss overview"); eq(r.body.bosses[0].busy, undefined, "no invented busy flag"); eq(r.body.bosses[0].attemptsRemaining, 2, "fresh attempts remaining");
eq((await req("GET", `/api/v1/boss/students/${idb}`, { cookie: ca })).status, 404, "foreign student hidden from boss");
eq((await req("GET", `/api/v1/boss/students/${id1}`, { cookie: cb })).status, 404, "foreign teacher cannot inspect");
eq((await req("GET", `/api/v1/boss/students/${id1}/nodes/${boss.id}`, { cookie: cb })).status, 404, "foreign teacher cannot inspect node");
const before = await req("GET", `/api/v1/learning/students/${id1}/rewards`, { cookie: ca });
async function attempt(cookie, sid, node, result, key) { return req("POST", `/api/v1/boss/students/${sid}/nodes/${node}/attempts`, { cookie, key, body: { result } }); }
eq((await attempt(cs1, id1, boss.id, "passed", k("self-pass"))).status, 403, "student cannot record own boss result");
eq((await attempt(ca, id1, boss.id, "unknown", k("bad-result"))).status, 400, "invalid result rejected");
eq((await attempt(cb, id1, boss.id, "passed", k("foreign-attempt"))).status, 404, "foreign teacher cannot record");
r = await attempt(ca, id1, boss.id, "failed", k("fail-1")); eq(r.status, 201, "failed attempt recorded"); eq(r.body.attempts, 1, "one attempt used"); eq(r.body.attemptsRemaining, 1, "one remaining"); eq(r.body.nodeCompleted, false, "failed does not complete"); eq(r.body.baseReward, null, "no base reward on failure"); eq(r.body.node.status, "in_progress", "boss started"); eq(r.body.balance.coins, 0, "no coins on failure"); eq(r.body.balance.xp, 0, "no xp on failure");
const firstAttemptId = r.body.attempt.id;
r = await attempt(ca, id1, boss.id, "failed", k("fail-1")); eq(r.status, 200, "same-key replay returns 200"); eq(r.body.replayed, true, "replay flagged"); eq(r.body.attempts, 1, "replay no extra attempt"); eq(r.body.balance.coins, 0, "replay no coins");
r = await attempt(ca, id1, boss.id, "failed", k("fail-2")); eq(r.status, 201, "second failure recorded"); eq(r.body.attempts, 2, "two used"); eq(r.body.attemptsRemaining, 0, "no attempts left"); eq((await req("GET", `/api/v1/learning/students/${id1}/rewards`, { cookie: ca })).body.transactions.length, before.body.transactions.length, "failed attempts add no ledger rows");
r = await attempt(ca, id1, boss.id, "passed", k("over-limit")); eq(r.status, 409, "limit blocks further attempts"); eq(r.body.error?.code, "ATTEMPTS_EXHAUSTED", "limit error code");
// Преподаватель снимает лимит через штатную конфигурацию курса.
r = await req("GET", `/api/v1/courses/${course.id}`, { cookie: ca }); const latestBoss = r.body.nodes.find(x => x.id === boss.id);
r = await req("PATCH", `/api/v1/courses/${course.id}/nodes/${boss.id}`, { cookie: ca, key: k("unlimited"), body: { expectedRevision: latestBoss.revision, bossConfig: { ...bossCfg, attemptsAllowed: null } } }); eq(r.status, 200, "owner removes limit"); eq(r.body.node.bossConfig.attemptsAllowed, null, "limit null stored");
const beforeBonus = await req("GET", `/api/v1/learning/students/${id1}/rewards`, { cookie: ca });
r = await attempt(ca, id1, boss.id, "passed_with_bonus", k("bonus")); eq(r.status, 201, "bonus victory recorded"); eq(r.body.attempts, 3, "three attempts total"); eq(r.body.attemptsRemaining, null, "unlimited remaining"); eq(r.body.nodeCompleted, true, "bonus completes node"); eq(r.body.node.status, "completed", "progress completed");
eq(r.body.baseReward.existing, false, "base newly granted"); eq(r.body.baseReward.transactions.find(x => x.rewardKind === "coins").amount, 120, "base standard coins"); eq(r.body.baseReward.transactions.find(x => x.rewardKind === "xp").amount, 30, "base standard xp");
eq(r.body.bonusReward.transactions.find(x => x.rewardKind === "coins").amount, 30, "bonus is high minus standard coins"); eq(r.body.bonusReward.transactions.find(x => x.rewardKind === "xp").amount, 15, "bonus xp");
eq(r.body.newlyUnlocked.map(x => x.code).sort(), ["boss_without_hints", "first_boss"], "two boss achievements unlocked"); eq(r.body.balance.coins, 240, "boss total with achievements"); eq(r.body.balance.xp, 115, "xp total with achievements"); eq(r.body.balance.level, 2, "level derived from xp");
const ledger = await req("GET", `/api/v1/learning/students/${id1}/rewards`, { cookie: ca });
eq(ledger.body.transactions.length - beforeBonus.body.transactions.length, 8, "base 2 + bonus 2 + two achievements x2 rows"); eq(ledger.body.balance.coins, ledger.body.transactions.filter(x => x.rewardKind === "coins").reduce((a, x) => a + x.amount, 0), "coins equal ledger sum"); eq(ledger.body.balance.xp, ledger.body.transactions.filter(x => x.rewardKind === "xp").reduce((a, x) => a + x.amount, 0), "xp equal ledger sum");
eq(ledger.body.achievements.find(x => x.code === "first_boss").unlockedAt !== null, true, "first boss achievement persisted"); eq(ledger.body.achievements.find(x => x.code === "boss_without_hints").unlockedAt !== null, true, "bonus achievement persisted");
r = await attempt(ca, id1, boss.id, "passed_with_bonus", k("bonus-repeat")); eq(r.status, 409, "cannot farm defeated boss"); eq(r.body.error?.code, "BOSS_ALREADY_DEFEATED", "defeated code"); eq((await req("GET", `/api/v1/learning/students/${id1}/rewards`, { cookie: ca })).body.balance.coins, 240, "no reward on repeat victory");
// Вторая ученица: обычная победа без бонуса.
r = await attempt(ca, id2, boss.id, "passed", k("plain-pass")); eq(r.status, 201, "plain pass recorded"); eq(r.body.baseReward.transactions.find(x => x.rewardKind === "coins").amount, 100, "low base coins for passed"); eq(r.body.newlyUnlocked.map(x => x.code), ["first_boss"], "only first boss achievement"); eq(r.body.balance.coins, 140, "plain total coins"); eq(r.body.balance.xp, 50, "plain total xp"); eq(r.body.bonusReward, null, "no bonus for plain pass");
// Покупки и экипировка ученика A.
eq((await req("POST", `/api/v1/me/shop/items/${fox.key}/purchase`, { cookie: ca })).status, 403, "teacher cannot buy for self");
r = await req("GET", "/api/v1/me/shop", { cookie: cs1 }); eq(r.status, 200, "student shop loaded"); eq(r.body.balance.coins, 240, "student sees own balance"); eq(r.body.items.find(x => x.key === fox.key).priceCoins, 40, "owner's price visible"); eq(r.body.items.find(x => x.key === fox.key).owned, false, "initially not owned"); eq(r.body.inventory.length, 0, "empty inventory");
let purchase = await req("POST", `/api/v1/me/shop/items/${fox.key}/purchase`, { cookie: cs1, key: k("buy-fox") }); eq(purchase.status, 201, "fox purchased"); eq(purchase.body.balance.coins, 200, "40 coins debited"); eq(purchase.body.entry.equipped, true, "first avatar auto-equipped"); eq(purchase.body.entry.pricePaidCoins, 40, "price paid recorded");
r = await req("POST", `/api/v1/me/shop/items/${fox.key}/purchase`, { cookie: cs1, key: k("buy-fox") }); eq(r.status, 200, "purchase replay 200"); eq(r.body.replayed, true, "purchase replay flagged"); eq(r.body.balance.coins, 200, "replay no second debit");
r = await req("POST", `/api/v1/me/shop/items/${fox.key}/purchase`, { cookie: cs1, key: k("buy-fox-2") }); eq(r.status, 409, "double purchase denied"); eq(r.body.error?.code, "ALREADY_OWNED", "owned code"); eq((await req("GET", "/api/v1/me/shop", { cookie: cs1 })).body.balance.coins, 200, "no debit on double purchase");
eq((await req("POST", `/api/v1/me/shop/items/no_such_item/purchase`, { cookie: cs1, key: k("buy-missing") })).status, 404, "missing item purchase denied");
r = await req("POST", `/api/v1/me/shop/items/${owl.key}/purchase`, { cookie: cs1, key: k("buy-owl") }); eq(r.status, 201, "second avatar purchased"); eq(r.body.balance.coins, 120, "80 coins debited"); eq(r.body.entry.equipped, false, "same slot stays on first avatar");
r = await req("POST", `/api/v1/me/shop/inventory/${owl.key}/equip`, { cookie: cs1 }); eq(r.status, 200, "second avatar equipped"); eq(r.body.entry.equipped, true, "owl equipped"); eq(r.body.inventory.filter(x => x.equipped).length, 1, "only one avatar equipped"); eq(r.body.inventory.find(x => x.item.key === owl.key).equipped, true, "owl active"); eq(r.body.inventory.find(x => x.item.key === fox.key).equipped, false, "fox auto-unequipped");
r = await req("POST", `/api/v1/me/shop/inventory/${fox.key}/unequip`, { cookie: cs1 }); eq(r.status, 200, "unequip owned item idempotent"); eq(r.body.entry.equipped, false, "fox already off");
r = await req("POST", `/api/v1/me/shop/inventory/${fox.key}/equip`, { cookie: cs1 }); eq(r.status, 200, "fox re-equipped"); eq(r.body.inventory.find(x => x.item.key === fox.key).equipped, true, "fox now active"); eq(r.body.inventory.find(x => x.item.key === owl.key).equipped, false, "owl now off");
eq((await req("POST", "/api/v1/me/shop/inventory/item_accessory_crown/equip", { cookie: cs1 })).status, 404, "cannot equip unowned item"); eq((await req("POST", `/api/v1/me/shop/inventory/${owl.key}/equip`, { cookie: cs2 })).status, 404, "other student cannot equip s1 item");
eq((await req("POST", `/api/v1/me/shop/inventory/${owl.key}/equip`, { cookie: csb })).status, 404, "foreign student inventory isolated");
r = await req("GET", "/api/v1/me/shop", { cookie: csb }); eq(r.body.balance.coins, 0, "foreign student has no rewards"); eq(r.body.inventory.length, 0, "foreign inventory empty");
// Неактивный товар, нехватка средств, бесплатный и пользовательский предмет.
r = await req("PATCH", `/api/v1/shop/items/${owl.key}`, { cookie: ca, key: k("deactivate-owl"), body: { expectedRevision: owl.revision, isActive: false } }); eq(r.status, 200, "owner deactivates item"); const owlOff = r.body.item;
r = await req("GET", "/api/v1/me/shop", { cookie: cs1 }); ok(!r.body.items.some(x => x.key === owl.key), "inactive item hidden from sale"); eq(r.body.inventory.find(x => x.item.key === owl.key).item.isActive, false, "owned inactive item still visible in inventory");
eq((await req("POST", `/api/v1/me/shop/inventory/${owl.key}/equip`, { cookie: cs1 })).status, 409, "inactive owned item cannot be equipped");
r = await req("POST", `/api/v1/me/shop/inventory/${fox.key}/unequip`, { cookie: cs1 }); eq(r.status, 200, "unequip before re-equip check"); eq(r.body.equipped.length, 0, "nothing equipped after unequip");
r = await req("POST", `/api/v1/me/shop/inventory/${fox.key}/equip`, { cookie: cs1 }); eq(r.status, 200, "active item can be equipped"); eq(r.body.equipped.length, 1, "active item equipped");
eq((await req("PATCH", `/api/v1/shop/items/${owl.key}`, { cookie: ca, body: { expectedRevision: owlOff.revision, isActive: true } })).status, 200, "owner reactivates item");
const crownBefore = await req("GET", "/api/v1/me/shop", { cookie: cs2 }); eq(crownBefore.body.balance.coins, 140, "second student's balance"); r = await req("POST", "/api/v1/me/shop/items/item_accessory_crown/purchase", { cookie: cs2, key: k("crown-too-expensive") }); eq(r.status, 409, "insufficient coins denied"); eq(r.body.error?.code, "INSUFFICIENT_COINS", "insufficient coins code"); eq((await req("GET", "/api/v1/me/shop", { cookie: cs2 })).body.balance.coins, 140, "no partial debit on insufficient purchase"); eq((await req("GET", "/api/v1/me/shop", { cookie: cs2 })).body.inventory.length, 0, "no inventory item on failed purchase");
const customKey = `item_t13_${sfx}`;
eq((await req("POST", "/api/v1/shop/items", { cookie: ca, key: k("custom-bad"), body: { key: "BAD KEY", title: "Плохой", slot: "badge", priceCoins: 0 } })).status, 400, "invalid custom item key rejected");
r = await req("POST", "/api/v1/shop/items", { cookie: ca, key: k("custom"), body: { key: customKey, code: `badge_${sfx}`, title: "Бесплатный значок T13", description: "Проверка нулевой цены", slot: "badge", priceCoins: 0, icon: "🎖️" } }); eq(r.status, 201, "custom free item created"); eq(r.body.item.revision, 1, "new item revision"); eq(r.body.item.priceCoins, 0, "zero price accepted");
r = await req("POST", "/api/v1/shop/items", { cookie: ca, key: k("custom-2"), body: { key: customKey, title: "Дубль", slot: "badge", priceCoins: 0 } }); eq(r.status, 409, "duplicate item key rejected");
const ledgerBeforeFree = await req("GET", `/api/v1/learning/students/${id1}/rewards`, { cookie: ca });
r = await req("POST", `/api/v1/me/shop/items/${customKey}/purchase`, { cookie: cs1, key: k("buy-free") }); eq(r.status, 201, "free item purchased"); eq(r.body.balance.coins, 120, "zero-price purchase does not debit or credit"); eq(r.body.entry.equipped, true, "free badge auto-equipped in free slot"); eq((await req("GET", `/api/v1/learning/students/${id1}/rewards`, { cookie: ca })).body.transactions.length, ledgerBeforeFree.body.transactions.length, "free item creates no coin ledger noise");
const finalLedger = await req("GET", `/api/v1/learning/students/${id1}/rewards`, { cookie: ca }); eq(finalLedger.body.balance.coins, 120, "final coin balance"); eq(finalLedger.body.balance.xp, 115, "purchases never spend xp"); eq(finalLedger.body.transactions.filter(x => x.amount < 0).map(x => x.amount).sort((a, b) => a - b), [-80, -40], "exactly two purchase debits"); eq(finalLedger.body.transactions.filter(x => x.source === "boss").length, 4, "exact four boss ledger rows"); ok(finalLedger.body.transactions.some(x => x.reason === "Покупка: Лис-исследователь"), "purchase reason recorded for audit");
r = await req("GET", "/api/v1/me/shop", { cookie: cs1 }); eq(r.body.inventory.length, 3, "three owned items"); eq(r.body.equipped.find(x => x.item.slot === "avatar").item.key, fox.key, "equipped avatar persisted as fox"); eq(r.body.equipped.find(x => x.item.slot === "badge").item.key, customKey, "equipped badge persisted");
eq((await req("POST", `/api/v1/me/boss`, { cookie: cs1 })).status, 405, "unsupported method on exact route"); eq((await req("POST", "/api/v1/shop/items", { cookie: cs1, body: {} })).status, 403, "student cannot create item"); eq((await req("GET", "/api/v1/me/shop", { cookie: cs2 })).status, 200, "second student isolated shop loads");
console.log(`STAGE23 BOSS SHOP API PASSED assertions=${n}; attempts=${firstAttemptId ? 1 : 0}; finalCoins=120; finalXp=115; inventory=3`);
