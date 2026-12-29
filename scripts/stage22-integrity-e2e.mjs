import pg from "pg";import assert from "node:assert/strict";import {createHash} from "node:crypto";import {readFile} from "node:fs/promises";
const pool=new pg.Pool({connectionString:process.env.T11_DATABASE_URL??"postgres://postgres@127.0.0.1:56032/tutor_flow_t11"});let n=0;const check=(v,m)=>{assert.ok(v,m);n++;};const c=await pool.connect();
try{
 const tables=(await c.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('learning_homework_assignments','learning_homework_submissions','learning_homework_attachments') ORDER BY table_name")).rows.map(r=>r.table_name);check(tables.length===3,"three T11 tables in PostgreSQL");
 const sub=(await c.query("SELECT * FROM learning_homework_submissions ORDER BY submitted_at LIMIT 1")).rows[0];check(!!sub,"submission exists");
 const att=(await c.query("SELECT * FROM learning_homework_attachments ORDER BY created_at LIMIT 1")).rows[0];check(!!att,"attachment exists");
 for(const [label,sql,params,code] of [
  ["UPDATE submission content",'UPDATE learning_homework_submissions SET submission_text=$2 WHERE id=$1',[sub.id,"подмена"],"55000"],
  ["DELETE submission",'DELETE FROM learning_homework_submissions WHERE id=$1',[sub.id],"55000"],
  ["DELETE assignment",'DELETE FROM learning_homework_assignments WHERE id=$1',[sub.assignment_id],"55000"],
  ["DELETE attachment",'DELETE FROM learning_homework_attachments WHERE id=$1',[att.id],"55000"],
  ["oversized attachment",'INSERT INTO learning_homework_attachments(teacher_id,student_id,assignment_id,submission_id,name,mime_type,size_bytes,storage_key,sha256) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[att.teacher_id,att.student_id,att.assignment_id,att.submission_id,"huge.png","image/png",5242881,"00000000-0000-4000-8000-000000000001","a".repeat(64)],"23514"],
  ["orphan attachment FK",'INSERT INTO learning_homework_attachments(teacher_id,student_id,assignment_id,submission_id,name,mime_type,size_bytes,storage_key,sha256) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[att.teacher_id,att.student_id,"00000000-0000-4000-8000-000000000099",att.submission_id,"orphan.png","image/png",10,"00000000-0000-4000-8000-000000000099","b".repeat(64)],"23503"],
 ]){await c.query("BEGIN");let err=null;try{await c.query(sql,params);}catch(e){err=e;}await c.query("ROLLBACK");check(err?.code===code,`${label} rejected (${code})`);}
 const keys=(await c.query("SELECT storage_key,sha256,name FROM learning_homework_attachments")).rows;check(keys.length>=2,"two persisted files available");
 for(const a of keys){const buf=await readFile("backend/data/homework/"+a.storage_key);check(buf.length>0,`${a.name} nonempty`);check(createHash("sha256").update(buf).digest("hex")===a.sha256,`${a.name} sha256 matches PostgreSQL metadata`);}
 const upd=(await c.query("UPDATE learning_homework_submissions SET teacher_comment='проверка' WHERE id=$1 RETURNING id",[sub.id])).rows[0];check(!!upd,"review metadata update still permitted");await c.query("UPDATE learning_homework_submissions SET teacher_comment=$2 WHERE id=$1",[sub.id,sub.teacher_comment]);
 console.log(`STAGE22 HOMEWORK INTEGRITY PASS assertions=${n}; immutableSubmissions=true; protectedFiles=true; diskMetadata=true`);
}finally{c.release();await pool.end();}
