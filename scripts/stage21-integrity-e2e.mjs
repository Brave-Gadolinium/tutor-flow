import pg from "pg";import assert from "node:assert/strict";
const pool=new pg.Pool({connectionString:process.env.T12_DATABASE_URL??"postgres://postgres@127.0.0.1:56032/tutor_flow_t12"});let n=0;const check=(v,m)=>{assert.ok(v,m);n++;};
const c=await pool.connect();
try{
 const tx=(await c.query("SELECT rt.id,rt.student_id FROM learning_reward_transactions rt JOIN student_achievements sa ON sa.student_id=rt.student_id LIMIT 1")).rows[0];check(!!tx,"ledger has transaction");
 for(const [label,sql,params] of [["UPDATE ledger",'UPDATE learning_reward_transactions SET amount=amount+1 WHERE id=$1',[tx.id]],["DELETE ledger",'DELETE FROM learning_reward_transactions WHERE id=$1',[tx.id]],["DELETE achievement",'DELETE FROM student_achievements WHERE student_id=$1',[tx.student_id]]]){await c.query("BEGIN");let failed=false;try{await c.query(sql,params);}catch(e){failed=true;check(e.code==="55000",`${label} rejected`);}await c.query("ROLLBACK");check(failed,`${label} must fail`);}
 const tables=(await c.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('learning_attendance','learning_reward_transactions','achievement_definitions','student_achievements') ORDER BY table_name")).rows.map(r=>r.table_name);check(tables.length===4,"four T12 tables in PostgreSQL");
 // Посещаемость нельзя прикрепить к несуществующему участнику: FK защищает игровую историю от каскадного удаления.
 const att=(await c.query("SELECT a.occurrence_id,a.student_id FROM learning_attendance a LIMIT 1")).rows[0];check(!!att,"attendance exists");
 await c.query("BEGIN");let bad=false;try{await c.query("DELETE FROM schedule_occurrences WHERE id=$1",[att.occurrence_id]);}catch(e){bad=e.code==="23503";}await c.query("ROLLBACK");check(bad,"occurrence with attendance cannot be deleted");
 console.log(`STAGE21 REWARDS INTEGRITY PASS assertions=${n}; appendOnlyLedger=true; protectedAchievements=true; attendanceFK=true`);
}finally{c.release();await pool.end();}
