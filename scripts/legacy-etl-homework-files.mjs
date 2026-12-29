#!/usr/bin/env node
/**
 * T15.3: перенос файлов сдачи ДЗ из уже принятого staging-пакета synthetic v4.
 * Запускается ПОСЛЕ legacy-etl-normalize.mjs и backend:build (использует тот же
 * валидатор MIME/размера/сигнатуры, что и приём файлов от ученика).
 * node scripts/legacy-etl-homework-files.mjs --teacher <uuid> --apply
 */
import crypto from 'node:crypto';
import process from 'node:process';
import pg from 'pg';
import { storeUploads, readStoredFile } from '../backend/dist/src/homework/storage.js';

function deterministicId(teacher,table,key){
  const h=crypto.createHash('sha256').update(`tutor-etl:v1:${teacher}:${table}:${key}`).digest();
  h[6]=(h[6]&0x0f)|0x40; h[8]=(h[8]&0x3f)|0x80;
  const hex=h.subarray(0,16).toString('hex');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}
const args=process.argv.slice(2), ti=args.indexOf('--teacher'), teacher=ti>=0?args[ti+1]:null, apply=args.includes('--apply');
const fail=(m,c=1)=>{console.error(`ETL HOMEWORK FILES FAILED: ${m}`);process.exitCode=c};
if(!teacher||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(teacher))fail('нужен --teacher <uuid>',2);
else if(!apply)fail('только явный --apply; без него команда ничего не пишет',2);
else if(!process.env.DATABASE_URL)fail('требуется DATABASE_URL',2);
else if(!process.env.HOMEWORK_STORAGE_DIR)fail('требуется явный HOMEWORK_STORAGE_DIR (новый пустой каталог импорта)',2);
else {
  const client=new pg.Client({connectionString:process.env.DATABASE_URL});
  let inTx=false, createdFiles=[];
  try {
    await client.connect(); await client.query('BEGIN'); inTx=true;
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',['etl-normalize:'+teacher]);
    const owner=await client.query("SELECT id FROM users WHERE id=$1 AND role='teacher' AND email_confirmed=true",[teacher]);
    if(!owner.rows[0])throw new Error('подтверждённый преподаватель не найден');
    const batches=await client.query('SELECT id FROM etl_import_batches WHERE teacher_id=$1',[teacher]);
    if(batches.rows.length!==1)throw new Error('нужен ровно один staging-пакет владельца');
    const batch=batches.rows[0];
    const staged=(await client.query("SELECT legacy_key,payload FROM etl_staged_rows WHERE batch_id=$1 AND table_name='homeworkSubmissions' ORDER BY ordinal",[batch.id])).rows;
    if(!staged.length)throw new Error('в staging нет сдач ДЗ');
    const mapped=(await client.query('SELECT entity_type,legacy_key,target_id FROM etl_id_map WHERE batch_id=$1',[batch.id])).rows;
    const existing=new Map(mapped.map(r=>[`${r.entity_type}:${r.legacy_key}`,r.target_id]));
    const idFor=(table,key)=>existing.get(table+':'+key)??deterministicId(teacher,table,key);
    const assignments=(await client.query("SELECT legacy_key,payload FROM etl_staged_rows WHERE batch_id=$1 AND table_name='homeworkAssignments' ORDER BY ordinal",[batch.id])).rows;

    // Старые вложения не смешиваем с импортом: допустимы только детерминированные id этого снимка.
    const planned=[]; const expectedIds=new Set();
    for(const r of staged){
      const p=r.payload, submissionId=idFor('homeworkSubmissions',r.legacy_key);
      const submission=(await client.query('SELECT id,assignment_id,revision FROM learning_homework_submissions WHERE id=$1',[submissionId])).rows[0];
      if(!submission)throw new Error(`сначала выполните normalize: сдача ${r.legacy_key} не найдена`);
      const assignmentId=idFor('homeworkAssignments',p.assignmentId);
      if(submission.assignment_id!==assignmentId||submission.revision!==p.revision)throw new Error(`сдача ${r.legacy_key} не совпадает с картой импорта`);
      const attachments=p.attachments??[];
      if(!Array.isArray(attachments)||attachments.length>3)throw new Error(`сдача ${r.legacy_key}: допустимо не более 3 вложений; снимок не исправляется молча`);
      for(const [position,a] of attachments.entries()){
        if(!a||typeof a!=='object'||typeof a.name!=='string'||typeof a.mimeType!=='string'||!Number.isInteger(a.size)||a.size<=0||typeof a.dataUrl!=='string')throw new Error(`сдача ${r.legacy_key}: некорректное описание вложения #${position+1}`);
        const match=/^data:([^;,]+);base64,([A-Za-z0-9+/]*={0,2})$/.exec(a.dataUrl);
        if(!match||match[1].toLowerCase()!==a.mimeType.toLowerCase())throw new Error(`сдача ${r.legacy_key}: вложение #${position+1} не является корректным data URL заявленного MIME`);
        if(Buffer.from(match[2],'base64').length!==a.size)throw new Error(`сдача ${r.legacy_key}: размер вложения #${position+1} не совпадает с данными`);
        const id=deterministicId(teacher,'homeworkAttachments',r.legacy_key+'#'+position);
        if(expectedIds.has(id))throw new Error('коллизия UUID вложений'); expectedIds.add(id);
        planned.push({legacyKey:r.legacy_key,position,id,submissionId,assignmentId,studentId:null,raw:a});
      }
    }
    for(const r of assignments){
      const a=r.payload.attachments??[];
      if(!Array.isArray(a))throw new Error(`задание ${r.legacy_key}: некорректный список вложений`);
      if(!a.length)continue;
      const subs=staged.filter(s=>s.payload.assignmentId===r.legacy_key);
      if(!subs.length)throw new Error(`задание ${r.legacy_key}: вложения без ни одной сдачи`);
      const latest=subs.slice().sort((x,y)=>y.payload.revision-x.payload.revision)[0];
      if(JSON.stringify(a)!==JSON.stringify(latest.payload.attachments??[]))throw new Error(`задание ${r.legacy_key}: вложения не совпадают с последней ревизией сдачи`);
    }
    const scopeIds=[...new Set([...planned.map(x=>x.assignmentId),...assignments.map(r=>idFor('homeworkAssignments',r.legacy_key))])];
    const preexisting=(await client.query('SELECT a.id,a.submission_id FROM learning_homework_attachments a JOIN learning_homework_submissions s ON s.id=a.submission_id WHERE s.assignment_id = ANY($1::uuid[])',[scopeIds])).rows;
    if(preexisting.some(r=>!expectedIds.has(r.id)))throw new Error('целевое хранилище вложений уже содержит строки вне карты этого снимка; импорт остановлен');
    let inserted=0,replayed=0,created=0;
    for(const f of planned){
      const assignment=(await client.query('SELECT student_id FROM learning_homework_assignments WHERE id=$1 AND teacher_id=$2',[f.assignmentId,teacher])).rows[0];
      if(!assignment)throw new Error(`задание для ${f.legacyKey} не найдено у преподавателя`);
      const old=(await client.query('SELECT * FROM learning_homework_attachments WHERE id=$1',[f.id])).rows[0];
      if(old){
        if(old.teacher_id!==teacher||old.student_id!==assignment.student_id||old.assignment_id!==f.assignmentId||old.submission_id!==f.submissionId||old.position!==f.position||old.name!==f.raw.name||old.mime_type!==f.raw.mimeType.toLowerCase()||old.size_bytes!==f.raw.size)throw new Error(`вложение ${f.legacyKey}#${f.position} не совпадает с уже импортированным`);
        let bytes;try{bytes=await readStoredFile(old.storage_key)}catch{throw new Error(`вложение ${f.legacyKey}#${f.position}: файл отсутствует в хранилище; автоматическое восстановление не выполняется`)}
        if(crypto.createHash('sha256').update(bytes).digest('hex')!==old.sha256)throw new Error(`вложение ${f.legacyKey}#${f.position}: SHA-256 файла не совпадает с БД`);
        replayed++; continue;
      }
      // UUID из другого класса не должен быть занят непричастной строкой.
      if((await client.query('SELECT 1 FROM learning_homework_attachments WHERE id=$1',[f.id])).rowCount)throw new Error('UUID вложения уже занят');
      const match=/^data:([^;,]+);base64,(.*)$/.exec(f.raw.dataUrl); let stored;
      try{stored=await storeUploads([{name:f.raw.name,mimeType:f.raw.mimeType,dataBase64:match[2]}])}
      catch(e){throw new Error(`вложение ${f.legacyKey}#${f.position} отклонено валидатором: ${e instanceof Error?e.message:'ошибка'}`)}
      createdFiles.push(...stored.files.map(x=>x.key));
      try{
        const s=stored.files[0];
        await client.query('INSERT INTO learning_homework_attachments(id,teacher_id,student_id,assignment_id,submission_id,position,name,mime_type,size_bytes,storage_key,sha256) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[f.id,teacher,assignment.student_id,f.assignmentId,f.submissionId,f.position,s.name,s.mimeType,s.sizeBytes,s.key,s.sha256]);
        inserted++; created++;
      }catch(e){await stored.cleanup();createdFiles=createdFiles.filter(k=>k!==stored.files[0].key);throw e}
    }
    await client.query('COMMIT'); inTx=false; createdFiles=[];
    console.log(`ETL HOMEWORK FILES ${inserted?'APPLIED':'REPLAY'} batch=${batch.id} submissions=${staged.length} filesInserted=${inserted} filesReplayed=${replayed} filesOnDiskCreated=${created}`);
  }catch(error){
    if(inTx){try{await client.query('ROLLBACK')}catch{}}
    for(const key of createdFiles){try{await (await import('node:fs/promises')).unlink((await import('node:path')).join(process.env.HOMEWORK_STORAGE_DIR,key))}catch{}}
    if(!process.exitCode)fail(error instanceof Error?error.message:'database error');
  }finally{try{await client.end()}catch{}}
}
