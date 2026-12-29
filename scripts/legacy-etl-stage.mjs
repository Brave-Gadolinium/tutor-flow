#!/usr/bin/env node
/**
 * T15.3 фаза B: атомально сохраняет проверенный снимок в неизменяемую
 * staging-область PostgreSQL. НЕ переносит строки в рабочие доменные таблицы.
 * Запуск: node scripts/legacy-etl-stage.mjs <file> --teacher <uuid> [--apply]
 * Без --apply выполняется только preflight и не требуется подключение к БД.
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import pg from 'pg';
import { preflight,TABLES } from './legacy-etl-preflight.mjs';

const fail=(message,code=1)=>{console.error(`ETL STAGE FAILED: ${message}`);process.exitCode=code};
const args=process.argv.slice(2);const file=args.find(a=>!a.startsWith('--')&&!/^[0-9a-f-]{36}$/i.test(a));
if(!file) fail('укажите файл снимка',2);
else if(!fs.existsSync(file)) fail('файл снимка не найден',2);
else {
 let raw;try{raw=JSON.parse(fs.readFileSync(file,'utf8'))}catch{fail('снимок не является корректным JSON')}
 if(raw){
  const report=preflight(raw);if(!report.ok){fail(`preflight отклонён: ошибок ${report.errors.length}`);console.error(JSON.stringify(report.errors,null,2))}
  else {
   const ti=args.indexOf('--teacher');const teacher=ti>=0?args[ti+1]:null;const apply=args.includes('--apply');
   if(!teacher||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(teacher)) fail('нужен --teacher <uuid преподавателя>',2);
   else if(!apply){console.log(`ETL STAGE DRY-RUN OK rows=${report.totalRows} tables=${TABLES.length} status=${report.status} writes=0`)}
   else if(!process.env.DATABASE_URL) fail('для --apply требуется DATABASE_URL',2);
   else {
    const client=new pg.Client({connectionString:process.env.DATABASE_URL});
    try{
     await client.connect();await client.query('BEGIN');await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',['etl-stage:'+teacher]);
     const owner=await client.query("SELECT id, role, email_confirmed FROM users WHERE id=$1",[teacher]);
     if(!owner.rows[0]){await client.query('ROLLBACK');fail('преподаватель не найден')}
     else if(owner.rows[0].role!=='teacher'||owner.rows[0].email_confirmed!==true){await client.query('ROLLBACK');fail('владелец staging должен быть подтверждённым преподавателем')}
     else {
      const prev=await client.query('SELECT id, source_sha256, status, total_rows FROM etl_import_batches WHERE teacher_id=$1 FOR UPDATE',[teacher]);
      if(prev.rows[0]){
       await client.query('ROLLBACK');
       if(prev.rows[0].source_sha256.trim()===report.sourceSha256) console.log(`ETL STAGE REPLAY batch=${prev.rows[0].id} rows=${prev.rows[0].total_rows} status=${prev.rows[0].status} newRows=0`);
       else fail('у преподавателя уже есть другой неизменяемый staging-пакет; требуется отдельная процедура разрешения/завершения переноса');
      } else {
       const status=report.warnings.length?'staged_with_warnings':'staged';
       const inserted=await client.query('INSERT INTO etl_import_batches (teacher_id, source_sha256, fingerprint, source_bytes, exported_at, status, total_rows, counts, report) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb) RETURNING id',[teacher,report.sourceSha256,report.fingerprint,report.sourceBytes,report.exportedAt,status,report.totalRows,JSON.stringify(report.counts),JSON.stringify({errors:report.errors,warnings:report.warnings,finance:report.finance,studentLedger:report.studentLedger,attachments:report.attachments,stage:report.stage})]);
       const batch=inserted.rows[0].id;let n=0;
       for(const table of TABLES)for(let ordinal=0;ordinal<raw[table].length;ordinal++){
        const row=raw[table][ordinal];const r=await client.query('INSERT INTO etl_staged_rows (batch_id,table_name,legacy_key,ordinal,payload) VALUES ($1,$2,$3,$4,$5::jsonb)',[batch,table,row.id,ordinal,JSON.stringify(row)]);if(r.rowCount!==1)throw new Error('row insert failed');n++;
       }
       if(n!==report.totalRows)throw new Error('row count mismatch');
       const check=await client.query('SELECT count(*)::int AS n, count(DISTINCT table_name)::int AS t, sum(octet_length(payload::text))::bigint AS bytes FROM etl_staged_rows WHERE batch_id=$1',[batch]);
       if(check.rows[0].n!==report.totalRows||check.rows[0].t!==TABLES.length)throw new Error('staged verification failed');
       await client.query('COMMIT');
       console.log(`ETL STAGE APPLIED batch=${batch} rows=${n} tables=${TABLES.length} status=${status} warnings=${report.warnings.length} newRows=${n} payloadBytes=${check.rows[0].bytes}`);
      }
     }
    }catch(error){try{await client.query('ROLLBACK')}catch{}if(!process.exitCode)fail(error instanceof Error?error.message:'database error');}
    finally{try{await client.end()}catch{}}
   }
  }
 }
}
