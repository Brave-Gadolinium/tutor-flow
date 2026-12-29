#!/usr/bin/env node
/**
 * T15.3, фаза A: только чтение и проверка локального снимка v4/schema3.
 * НЕ пишет в PostgreSQL и не является импортёром. Нужна как обязательный
 * предохранитель перед будущим переносом: ошибки и неоднозначности не должны
 * превращаться в частично перенесённые данные.
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import process from 'node:process';

export const TABLES = ['students','recurringLessons','lessonOverrides','payments','settings','studentProfiles','courses','courseNodes','studentNodeProgress','lessonAttendances','homeworkAssignments','homeworkSubmissions','rewardTransactions','achievements','studentAchievements','characterItems','studentInventoryItems','bossAttempts','levelUpEvents'];
const iso=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
const int=(v,min=0)=>Number.isSafeInteger(v)&&v>=min;
const nonempty=v=>typeof v==='string'&&v.trim().length>0;
export function levelForXp(xp){let level=1;while(xp>=100*level){xp-=100*level;level++}return level}
export function preflight(raw){
  const errors=[],warnings=[];
  const fail=(code,table,id,detail)=>errors.push({code,table,id:id??null,detail});
  if(raw===null||typeof raw!=='object'||Array.isArray(raw))return {ok:false,errors:[{code:'NOT_OBJECT',table:null,id:null,detail:'Корень должен быть объектом'}],warnings:[],counts:{},databaseWrites:0,status:'rejected'};
  if(raw.version!==4||raw.schemaVersion!==3)fail('UNSUPPORTED_FORMAT',null,null,'Ожидается version=4,schemaVersion=3');
  if(!iso(raw.exportedAt))fail('BAD_EXPORTED_AT',null,null,'exportedAt не ISO-дата');
  for(const key of Object.keys(raw))if(!['version','schemaVersion','exportedAt',...TABLES].includes(key))fail('UNKNOWN_FIELD',null,null,String(key));
  const rows={};
  for(const table of TABLES){
    if(!Array.isArray(raw[table])){fail('MISSING_TABLE',table,null,'Таблица отсутствует или не массив');rows[table]=[];continue}
    rows[table]=raw[table];const ids=new Set();
    raw[table].forEach((row,index)=>{
      const id=typeof row?.id==='string'?row.id:`#${index}`;
      if(row===null||typeof row!=='object'||Array.isArray(row)){fail('BAD_ROW',table,id,'Строка не объект');return}
      if(!nonempty(row.id))fail('BAD_ID',table,id,'Нет строкового id');else if(ids.has(row.id))fail('DUPLICATE_ID',table,id,'Повтор id');else ids.add(row.id);
      if('createdAt' in row&&!iso(row.createdAt))fail('BAD_TIME',table,id,'createdAt не ISO-дата');
      if('updatedAt' in row&&!iso(row.updatedAt))fail('BAD_TIME',table,id,'updatedAt не ISO-дата');
    });
  }
  if(errors.some(e=>['MISSING_TABLE','BAD_ROW'].includes(e.code)))return {ok:false,errors,warnings,counts:{},totalRows:0,databaseWrites:0,status:'rejected'};
  const ids={};for(const t of TABLES)ids[t]=new Set(rows[t].map(r=>r.id));
  const has=(t,id)=>typeof id==='string'&&ids[t].has(id);
  const ref=(table,row,field,target,required=true)=>{if(row[field]==null&&!required)return;if(!has(target,row[field]))fail('UNKNOWN_REFERENCE',table,row.id,`${field} → ${target}:${row[field]}`)};
  for(const r of rows.students){if(!nonempty(r.name))fail('BAD_STUDENT', 'students',r.id,'Пустое имя');if(!int(r.defaultHourlyRate))fail('BAD_RATE','students',r.id,'Ставка должна быть целой неотрицательной суммой');}
  for(const r of rows.recurringLessons){if(![...r.participantIds??[]].every(id=>has('students',id)))fail('UNKNOWN_REFERENCE','recurringLessons',r.id,'participantIds');if(!int(r.durationMin,1))fail('BAD_DURATION','recurringLessons',r.id,'durationMin')}
  for(const r of rows.lessonOverrides){
    if(!iso(r.startsAt))fail('BAD_TIME','lessonOverrides',r.id,'startsAt');if(!int(r.durationMin,1))fail('BAD_DURATION','lessonOverrides',r.id,'durationMin');
    for(const c of r.participantCharges??[]){if(!has('students',c.studentId))fail('UNKNOWN_REFERENCE','lessonOverrides',r.id,'participantCharges.studentId');if(!int(c.finalPrice)||!int(c.hourlyRateSnapshot))fail('BAD_MONEY','lessonOverrides',r.id,'charge');if(c.isPaid){if(!iso(c.paidAt))fail('BAD_TIME','lessonOverrides',r.id,'paidAt');ref('lessonOverrides',c,'paymentId','payments')}else if(c.paymentId!=null)fail('PAID_FLAG_MISMATCH','lessonOverrides',r.id,'paymentId без isPaid')}
  }
  const paymentRef=new Map(rows.payments.map(p=>[p.id,p]));
  for(const p of rows.payments){ref('payments',p,'studentId','students');ref('payments',p,'lessonOverrideId','lessonOverrides',false);if(!int(p.amount,1))fail('BAD_MONEY','payments',p.id,'amount');if(!iso(p.paidAt))fail('BAD_TIME','payments',p.id,'paidAt')}
  let paidCharges={};for(const l of rows.lessonOverrides)for(const c of l.participantCharges??[])if(c.isPaid&&c.paymentId){const p=paymentRef.get(c.paymentId);if(!p){continue}if(p.studentId!==c.studentId||p.lessonOverrideId!==l.id)fail('PAYMENT_LINK_MISMATCH','payments',p.id,'оплата не совпадает с учеником/занятием');paidCharges[p.id]=(paidCharges[p.id]??0)+c.finalPrice}
  for(const p of rows.payments){if((paidCharges[p.id]??0)!==p.amount)fail('PAYMENT_TOTAL_MISMATCH','payments',p.id,`amount=${p.amount}, charges=${paidCharges[p.id]??0}`)}
  for(const r of rows.courses){if(!nonempty(r.title))fail('BAD_COURSE','courses',r.id,'title');if(typeof r.rewardConfig!=='object'||!r.rewardConfig)fail('BAD_COURSE','courses',r.id,'rewardConfig');}
  for(const n of rows.courseNodes){ref('courseNodes',n,'courseId','courses');if(!int(n.position,1))fail('BAD_POSITION','courseNodes',n.id,'position');const same=rows.courseNodes.filter(x=>x.courseId===n.courseId&&x.position===n.position);if(same.length>1)fail('DUPLICATE_POSITION','courseNodes',n.id,'позиция в курсе');for(const pre of n.prerequisiteNodeIds??[])if(!has('courseNodes',pre)||rows.courseNodes.find(x=>x.id===pre).courseId!==n.courseId)fail('UNKNOWN_REFERENCE','courseNodes',n.id,'prerequisiteNodeIds:'+pre);if(!int(n.requiredLevel,1))fail('BAD_LEVEL','courseNodes',n.id,'requiredLevel')}
  const roots=rows.courseNodes.filter(n=>!n.prerequisiteNodeIds?.length);for(const c of rows.courses)if(roots.filter(n=>n.courseId===c.id).length!==1)fail('COURSE_ROOT','courses',c.id,'нужен ровно один стартовый узел');
  const visiting=new Set(),done=new Set();const nodeMap=new Map(rows.courseNodes.map(n=>[n.id,n]));const visit=id=>{if(visiting.has(id)){fail('COURSE_CYCLE','courseNodes',id,'цикл предшественников');return}if(done.has(id))return;visiting.add(id);for(const pre of nodeMap.get(id)?.prerequisiteNodeIds??[])if(nodeMap.has(pre))visit(pre);visiting.delete(id);done.add(id)};for(const n of rows.courseNodes)visit(n.id);
  for(const r of rows.studentProfiles){ref('studentProfiles',r,'studentId','students');if(rows.studentProfiles.filter(x=>x.studentId===r.studentId).length>1)fail('DUPLICATE_PROFILE','studentProfiles',r.id,'у ученика один профиль');if(!int(r.coinsBalance)||!int(r.xp)||!int(r.level,1))fail('BAD_PROFILE_BALANCE','studentProfiles',r.id,'coins/xp/level');ref('studentProfiles',r,'currentCourseId','courses',false);ref('studentProfiles',r,'currentNodeId','courseNodes',false)}
  for(const r of rows.studentNodeProgress){ref('studentNodeProgress',r,'studentId','students');ref('studentNodeProgress',r,'nodeId','courseNodes')}
  for(const r of rows.lessonAttendances){ref('lessonAttendances',r,'lessonOverrideId','lessonOverrides');ref('lessonAttendances',r,'studentId','students');if(!['present','absent','late','excused'].includes(r.status))fail('BAD_ATTENDANCE','lessonAttendances',r.id,String(r.status))}
  for(const r of rows.homeworkAssignments){ref('homeworkAssignments',r,'studentId','students');ref('homeworkAssignments',r,'lessonOverrideId','lessonOverrides',false);ref('homeworkAssignments',r,'courseNodeId','courseNodes',false);if(r.dueAt!=null&&!iso(r.dueAt))fail('BAD_TIME','homeworkAssignments',r.id,'dueAt')}
  for(const r of rows.homeworkSubmissions){ref('homeworkSubmissions',r,'assignmentId','homeworkAssignments');if(!int(r.revision,1))fail('BAD_REVISION','homeworkSubmissions',r.id,'revision');if(rows.homeworkSubmissions.filter(x=>x.assignmentId===r.assignmentId&&x.revision===r.revision).length>1)fail('DUPLICATE_REVISION','homeworkSubmissions',r.id,'ревизия');if(!iso(r.submittedAt))fail('BAD_TIME','homeworkSubmissions',r.id,'submittedAt')}
  let ledger={};
  for(const r of rows.rewardTransactions){ref('rewardTransactions',r,'studentId','students');if(!['coins','xp'].includes(r.rewardKind))fail('BAD_REWARD_KIND','rewardTransactions',r.id,r.rewardKind);if(!Number.isSafeInteger(r.amount)||r.amount===0)fail('BAD_REWARD_AMOUNT','rewardTransactions',r.id,r.amount);if(r.reversalOfId!=null&&!has('rewardTransactions',r.reversalOfId))fail('UNKNOWN_REFERENCE','rewardTransactions',r.id,'reversalOfId');if(r.reversalOfId&&r.amount>0)fail('BAD_REVERSAL','rewardTransactions',r.id,'сторно должно быть отрицательным');if(r.idempotencyKey!=null&&rows.rewardTransactions.filter(x=>x.rewardKind===r.rewardKind&&x.studentId===r.studentId&&x.idempotencyKey===r.idempotencyKey&&!x.reversalOfId).length>1)fail('DUPLICATE_REWARD_KEY','rewardTransactions',r.id,'idempotencyKey');if(!iso(r.createdAt))fail('BAD_TIME','rewardTransactions',r.id,'createdAt');ledger[r.studentId]??={coins:0,xp:0};if(['coins','xp'].includes(r.rewardKind))ledger[r.studentId][r.rewardKind]+=r.amount}
  for(const r of rows.achievements){if(rows.achievements.filter(x=>x.code===r.code).length>1)fail('DUPLICATE_ACHIEVEMENT','achievements',r.id,r.code);if(!int(r.rewardCoins)||!int(r.rewardXp))fail('BAD_ACHIEVEMENT','achievements',r.id,'reward')}
  for(const r of rows.studentAchievements){ref('studentAchievements',r,'studentId','students');ref('studentAchievements',r,'achievementId','achievements');ref('studentAchievements',r,'rewardTransactionId','rewardTransactions',false);if(rows.studentAchievements.filter(x=>x.studentId===r.studentId&&x.achievementId===r.achievementId).length>1)fail('DUPLICATE_UNLOCK','studentAchievements',r.id,'достижение ученика')}
  for(const r of rows.characterItems){if(rows.characterItems.filter(x=>x.code===r.code).length>1)fail('DUPLICATE_ITEM','characterItems',r.id,r.code);if(!int(r.priceCoins))fail('BAD_PRICE','characterItems',r.id,'priceCoins')}
  for(const r of rows.studentInventoryItems){ref('studentInventoryItems',r,'studentId','students');ref('studentInventoryItems',r,'itemId','characterItems');if(rows.studentInventoryItems.filter(x=>x.studentId===r.studentId&&x.itemId===r.itemId).length>1)fail('DUPLICATE_INVENTORY','studentInventoryItems',r.id,'повтор предмета');if(!iso(r.purchasedAt))fail('BAD_TIME','studentInventoryItems',r.id,'purchasedAt')}
  for(const r of rows.bossAttempts){ref('bossAttempts',r,'studentId','students');ref('bossAttempts',r,'nodeId','courseNodes');ref('bossAttempts',r,'lessonOverrideId','lessonOverrides',false);if(!iso(r.createdAt))fail('BAD_TIME','bossAttempts',r.id,'createdAt')}
  for(const r of rows.levelUpEvents){ref('levelUpEvents',r,'studentId','students');ref('levelUpEvents',r,'xpTransactionId','rewardTransactions');const tx=rows.rewardTransactions.find(x=>x.id===r.xpTransactionId);if(!tx||tx.rewardKind!=='xp'||tx.studentId!==r.studentId)fail('BAD_LEVEL_TX','levelUpEvents',r.id,'нужна XP-транзакция этого ученика');if(!int(r.fromLevel,1)||!int(r.toLevel,2)||r.toLevel<=r.fromLevel)fail('BAD_LEVEL_EVENT','levelUpEvents',r.id,'from/to');}
  const studentLedger={};let paymentKopecks=0;
  for(const p of rows.studentProfiles){const expected={coins:ledger[p.studentId]?.coins??0,xp:ledger[p.studentId]?.xp??0};const derivedLevel=levelForXp(expected.xp);studentLedger[p.studentId]={studentId:p.studentId,snapshotCoins:p.coinsBalance,snapshotXp:p.xp,snapshotLevel:p.level,ledgerCoins:expected.coins,ledgerXp:expected.xp,derivedLevel};if(p.coinsBalance!==expected.coins||p.xp!==expected.xp)fail('BALANCE_MISMATCH','studentProfiles',p.id,`снимок ${p.coinsBalance}/${p.xp}, ledger ${expected.coins}/${expected.xp}`);if(p.level!==derivedLevel)warnings.push({code:'DERIVED_LEVEL_DIFFERS',table:'studentProfiles',id:p.id,detail:`снимок ${p.level}, по ledger XP ${derivedLevel}; импорт обязан вывести уровень из журнала и показать расхождение`})}
  paymentKopecks=rows.payments.reduce((sum,p)=>sum+(int(p.amount,1)?p.amount:0),0);const charges=[];for(const l of rows.lessonOverrides)for(const c of l.participantCharges??[])charges.push({lessonId:l.id,...c});const counters={counts:Object.fromEntries(TABLES.map(t=>[t,rows[t].length])),totalRows:TABLES.reduce((s,t)=>s+rows[t].length,0),sourceBytes:Buffer.byteLength(JSON.stringify(raw))};
  const report={ok:errors.length===0,status:errors.length?'rejected':warnings.length?'requires_reconciliation':'ready_for_import_design',stage:'preflight-only',databaseWrites:0,exportedAt:raw.exportedAt,counts:counters.counts,totalRows:counters.totalRows,sourceBytes:counters.sourceBytes,errors,warnings,finance:{payments:rows.payments.length,paymentKopecks,paidCharges:Object.keys(paidCharges).length,charges:charges.length,debtCharges:charges.filter(c=>!c.isPaid).length,unlinkedLegacyPaidCharges:charges.filter(c=>c.isPaid&&!c.paymentId).length},studentLedger,attachments:{submissions:rows.homeworkSubmissions.length,embeddedFiles:rows.homeworkSubmissions.reduce((s,r)=>s+(Array.isArray(r.attachments)?r.attachments.length:0),0),note:'В снимке v4 вложены только метаданные/встроенные данные; бинарные файлы требуют отдельного сопоставления.'}};
  report.sourceSha256=crypto.createHash('sha256').update(JSON.stringify(raw)).digest('hex');report.fingerprint=crypto.createHash('sha256').update(TABLES.map(t=>`${t}:${rows[t].map(r=>r.id).sort().join(',')}`).join('\n')).digest('hex');return report;
}
if(import.meta.url===`file:///${process.argv[1]?.replace(/\\/g,'/').replace(/^\//,'')}`){
 const args=process.argv.slice(2);const file=args.find(a=>!a.startsWith('--'));
 if(!file){console.error('Использование: node scripts/legacy-etl-preflight.mjs <backup-v4.json> [--out report.json] [--self-test]');process.exitCode=2}else if(!fs.existsSync(file)){console.error('Файл снимка не найден');process.exitCode=2}else{
  let raw;try{raw=JSON.parse(fs.readFileSync(file,'utf8'))}catch{console.error('Снимок не является корректным JSON');process.exitCode=1}
  if(raw){const report=preflight(raw);const out=args.indexOf('--out');if(out>=0&&args[out+1])fs.writeFileSync(args[out+1],JSON.stringify(report,null,2)+'\n');console.log(`LEGACY ETL PREFLIGHT ${report.ok?'OK':'FAILED'} status=${report.status} tables=${TABLES.length} rows=${report.totalRows} errors=${report.errors.length} warnings=${report.warnings.length} sha256=${report.sourceSha256} writes=${report.databaseWrites}`);if(!report.ok){console.error(JSON.stringify({errors:report.errors,warnings:report.warnings},null,2));process.exitCode=1}}
 }
}
