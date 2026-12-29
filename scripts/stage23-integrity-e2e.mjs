import pg from "pg";
import assert from "node:assert/strict";
const pool = new pg.Pool({ connectionString: process.env.T13_DATABASE_URL ?? "postgres://postgres@127.0.0.1:56032/tutor_flow_t13" });
let n = 0; const check = (v, m) => { assert.ok(v, m); n++; };
const c = await pool.connect();
try {
  const tables = (await c.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('boss_attempts','character_items','student_inventory') ORDER BY table_name")).rows.map(r => r.table_name);
  check(tables.length === 3, "three T13 tables exist in PostgreSQL");
  const attempt = (await c.query("SELECT id FROM boss_attempts LIMIT 1")).rows[0]; check(!!attempt, "attempt history exists");
  for (const [label, sql, params] of [
    ["UPDATE boss attempt", "UPDATE boss_attempts SET result='passed' WHERE id=$1", [attempt.id]],
    ["DELETE boss attempt", "DELETE FROM boss_attempts WHERE id=$1", [attempt.id]],
  ]) {
    await c.query("BEGIN"); let failed = false;
    try { await c.query(sql, params); } catch (e) { failed = true; check(e.code === "55000", `${label} error is append-only protection`); }
    await c.query("ROLLBACK"); check(failed, `${label} must fail`);
  }
  const owned = (await c.query("SELECT item_key, teacher_id FROM student_inventory LIMIT 1")).rows[0]; check(!!owned, "owned inventory item exists");
  await c.query("BEGIN"); let fk = false;
  try { await c.query("DELETE FROM character_items WHERE item_key=$1 AND teacher_id=$2", [owned.item_key, owned.teacher_id]); } catch (e) { fk = e.code === "23503"; }
  await c.query("ROLLBACK"); check(fk, "catalog item referenced by owned inventory cannot be deleted");
  const bad = await c.query("SELECT count(*)::int AS n FROM learning_reward_transactions WHERE source='boss' AND amount<0");
  check(bad.rows[0].n === 0, "boss awards never produce negative ledger rows");
  console.log(`STAGE23 BOSS SHOP INTEGRITY PASS assertions=${n}; appendOnlyAttempts=true; protectedCatalogItems=true; bossRewardsNonNegative=true`);
} finally { c.release(); await pool.end(); }
