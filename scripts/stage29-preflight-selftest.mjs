import fs from 'node:fs';
import assert from 'node:assert/strict';
import { preflight,TABLES } from './legacy-etl-preflight.mjs';
const original=JSON.parse(fs.readFileSync('test-data/synthetic-backup-v4.json','utf8'));
const base=preflight(original);assert.equal(base.ok,true);assert.equal(TABLES.length,19);assert.equal(base.totalRows,102);assert.equal(base.finance.paymentKopecks,9331);assert.equal(base.warnings.length,2);assert.equal(base.databaseWrites,0);assert.deepEqual(preflight(original),base,'deterministic report');
const cases=[
 ['duplicate student id',x=>x.students.push({...x.students[0]}),'DUPLICATE_ID'],
 ['missing table',x=>delete x.homeworkSubmissions,'MISSING_TABLE'],
 ['unknown format',x=>x.schemaVersion=2,'UNSUPPORTED_FORMAT'],
 ['unknown student ref',x=>x.payments[0].studentId='missing','UNKNOWN_REFERENCE'],
 ['payment total drift',x=>x.payments[0].amount++, 'PAYMENT_TOTAL_MISMATCH'],
 ['paid flag without payment',x=>{const c=x.lessonOverrides[0].participantCharges[0];c.paymentId='missing'},'UNKNOWN_REFERENCE'],
 ['unknown achievement',x=>x.studentAchievements[0].achievementId='missing','UNKNOWN_REFERENCE'],
 ['bad inventory',x=>x.studentInventoryItems[0].itemId='missing','UNKNOWN_REFERENCE'],
 ['duplicate revision',x=>x.homeworkSubmissions.push({...x.homeworkSubmissions[0],id:'dup-rev'}),'DUPLICATE_REVISION'],
 ['negative coins mismatch',x=>x.studentProfiles[0].coinsBalance--,'BALANCE_MISMATCH'],
 ['unknown reversal',x=>x.rewardTransactions[0].reversalOfId='missing','UNKNOWN_REFERENCE'],
 ['unknown boss node',x=>x.bossAttempts[0].nodeId='missing','UNKNOWN_REFERENCE'],
 ['course cycle',x=>{x.courseNodes[0].prerequisiteNodeIds=[x.courseNodes[1].id];x.courseNodes[1].prerequisiteNodeIds=[x.courseNodes[0].id]},'COURSE_CYCLE'],
 ['bad attendance',x=>x.lessonAttendances[0].status='holiday','BAD_ATTENDANCE'],
 ['bad date',x=>x.exportedAt='not-a-date','BAD_EXPORTED_AT'],
 ['extra table',x=>x.unknown=[], 'UNKNOWN_FIELD'],
];
for(const [name,mutate,code] of cases){const copy=structuredClone(original);mutate(copy);const r=preflight(copy);assert.equal(r.ok,false,name);assert.ok(r.errors.some(e=>e.code===code),`${name}: expected ${code}, got ${r.errors.map(e=>e.code)}`);assert.equal(r.databaseWrites,0)}
for(const text of ['{nope','[]','null']){let raw;try{raw=JSON.parse(text)}catch{raw=null}if(text!=='null'&&raw===null)continue;assert.equal(preflight(raw).ok,false)}
console.log(`STAGE29 ETL PREFLIGHT SELF-TEST PASS cases=${cases.length+1} tables=${TABLES.length} rows=${base.totalRows} writes=0`);
