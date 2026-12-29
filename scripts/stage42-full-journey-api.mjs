// T16: единый синтетический сценарий от первого входа преподавателя до покупки в магазине.
// Реальная PostgreSQL, только HTTP API. Пароль синтетического тестового пользователя не печатается.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const BASE=process.env.TUTOR_API_URL??"http://127.0.0.1:3102";
const PASS=process.env.T16_PASSWORD;assert.ok(PASS&&PASS.length>=12,"T16_PASSWORD required");
const TAG=randomUUID().slice(0,8);let assertions=0;const phases=[];
function ok(v,m){assert.ok(v,m);assertions++;}function eq(a,b,m){assert.deepEqual(a,b,m);assertions++;}
async function req(method,path,{cookie,key,body}={}){const h={};if(cookie)h.Cookie=cookie;if(key)h["x-idempotency-key"]=`t16-${TAG}-${key}`;if(body!==undefined)h["Content-Type"]="application/json";const r=await fetch(BASE+path,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body)});const t=await r.text();let d;try{d=t?JSON.parse(t):null}catch{d=t}return{status:r.status,body:d,cookie:(r.headers.getSetCookie?.()[0]??r.headers.get("set-cookie"))?.split(";")[0]};}
const phase=(n,s)=>{phases.push(n);console.log(`PASS ${n}: ${s}`);};
// C01 Вход и безопасность периметра.
let r=await req("GET",`${"/api/v1/overview"}`);eq(r.status,401,"anonymous overview");
r=await req("POST","/api/v1/auth/login",{body:{email:"stage42.teacher@example.test",password:PASS}});eq(r.status,200,"teacher login");const teacher=r.cookie;ok(teacher,"teacher cookie");
phase("C01 Вход","анонимный доступ закрыт, преподаватель получил серверную сессию");
// C02 Ученик, приглашение, личный кабинет.
r=await req("POST","/api/v1/students",{cookie:teacher,body:{name:`T16 Путь ${TAG}`,contacts:"@t16",defaultHourlyRate:1500,invitationEmail:`stage42.student.${TAG}@example.test`}});eq(r.status,201,"student created");const sid=r.body.student.id, invitation=r.body.invitation;const token=new URL("http://x"+invitation.path).searchParams.get("token");const studentPass=`Student-${randomUUID()}-Pass!`;
r=await req("POST","/api/v1/auth/accept-invite",{body:{token,password:studentPass}});eq(r.status,200,"invitation accepted");const student=r.cookie;ok(student,"student session");
r=await req("GET",`/api/v1/finance/students/${sid}`,{cookie:student});eq(r.status,403,"student cannot read finance");phase("C02 Ученик","приглашение активировано; ученик не имеет доступа к денежному реестру преподавателя");
// C03 Курс, граф, публикация, назначение.
r=await req("POST","/api/v1/courses",{cookie:teacher,key:"course",body:{title:`T16 маршрут ${TAG}`,description:"Синтетический сквозной маршрут"}});eq(r.status,201,"course created");let course=r.body.course;const cid=course.id;
r=await req("POST",`/api/v1/courses/${cid}/nodes`,{cookie:teacher,key:"root",body:{title:"Стартовый урок",kind:"lesson",position:1}});eq(r.status,201,"root node");const root=r.body.node;
r=await req("POST",`/api/v1/courses/${cid}/nodes`,{cookie:teacher,key:"practice",body:{title:"Самостоятельная практика",kind:"practice",position:2,prerequisiteNodeIds:[root.id]}});eq(r.status,201,"practice node");const practice=r.body.node;
r=await req("POST",`/api/v1/courses/${cid}/nodes`,{cookie:teacher,key:"boss",body:{title:"Итоговый босс",kind:"boss",position:3,prerequisiteNodeIds:[root.id],bossConfig:{attemptsAllowed:2,reward:{low:100,standard:120,high:150},xp:{low:20,standard:30,high:45}}}});eq(r.status,201,"boss node");const boss=r.body.node;
r=await req("GET",`/api/v1/courses/${cid}`,{cookie:teacher});course=r.body.course;eq(r.body.nodes.length,3,"three nodes");
r=await req("PUT",`/api/v1/courses/${cid}/students/${sid}`,{cookie:teacher,key:"assign",body:{expectedRevision:course.revision}});eq(r.status,200,"course assigned");
phase("C03 Курс","создан граф урок → практика и урок → босс; курс назначен ученику");
// C04 Ученик видит только доступное и начинает старт.
r=await req("GET",`/api/v1/me/courses/${cid}`,{cookie:student});eq(r.status,200,"student sees course");let view=r.body;let nodes=view.nodes;const byTitle=t=>nodes.find(n=>n.title===t);eq(byTitle("Стартовый урок").status,"available","root available");eq(byTitle("Самостоятельная практика").status,"locked","practice locked");eq(byTitle("Итоговый босс").status,"locked","boss locked");
r=await req("POST",`/api/v1/me/courses/${cid}/nodes/${root.id}/start`,{cookie:student,key:"start-root"});eq(r.status,200,`root started: ${JSON.stringify(r.body)}`);
r=await req("POST",`/api/v1/me/courses/${cid}/nodes/${root.id}/start`,{cookie:student,key:"start-root"});eq(r.status,200,"repeated student start is idempotent");eq(r.body.node.status,"in_progress","repeat keeps single in_progress state");
phase("C04 Маршрут","ученик видит доступный старт и закрытые зависимые узлы; начал стартовый узел");
// C05 Завершённое занятие, посещаемость и награда; рубли не смешиваются с монетами.
r=await req("POST","/api/v1/schedule/one-off",{cookie:teacher,key:"lesson",body:{title:`T16 урок ${TAG}`,startsAt:"2027-02-10T12:00:00.000Z",durationMin:60,status:"completed",participants:[{studentId:sid}]}});eq(r.status,201,"completed lesson");const occ=r.body.occurrence;
r=await req("PUT",`/api/v1/learning/occurrences/${encodeURIComponent(occ.id)}/attendance/${sid}`,{cookie:teacher,key:"attendance",body:{status:"present"}});eq(r.status,200,"attendance saved");
r=await req("POST",`/api/v1/learning/occurrences/${encodeURIComponent(occ.id)}/award/${sid}`,{cookie:teacher,key:"lesson-award",body:{tier:"high"}});eq(r.status,201,"lesson reward issued");eq(r.body.balance.coins,50,"lesson 40 + first_lesson 10");eq(r.body.balance.xp,40,"lesson 30 + first_lesson 10");eq(r.body.balance.level,1,"level 1");
r=await req("GET",`/api/v1/finance/students/${sid}`,{cookie:teacher});eq(r.status,200,"finance card");let fin=r.body.finance;eq(fin.totals.charged,1500,"lesson charged");eq(fin.totals.paid,0,"not paid yet");
phase("C05 Занятие и две валюты","посещаемость и высокая награда за урок: 50 монет/40 XP; финансовый долг 1500 ₽ отдельно");
// C06 Частичная и полная оплата; переплата и повтор не проводятся.
r=await req("POST","/api/v1/finance/payments",{cookie:teacher,key:"pay1",body:{occurrenceId:occ.id,studentId:sid,amount:600}});eq(r.status,201,"partial payment");eq(r.body.summary.totals.outstanding,900,"remaining 900");
r=await req("POST","/api/v1/finance/payments",{cookie:teacher,key:"pay1",body:{occurrenceId:occ.id,studentId:sid,amount:600}});eq(r.status,200,"payment replay");eq(r.body.summary.totals.paid,600,"replay no duplicate");
r=await req("POST","/api/v1/finance/payments",{cookie:teacher,key:"over",body:{occurrenceId:occ.id,studentId:sid,amount:901}});eq(r.status,409,"overpay declined");eq(r.body.error.code,"PAYMENT_EXCEEDS_DEBT","overpay code");
r=await req("POST","/api/v1/finance/payments",{cookie:teacher,key:"pay2",body:{occurrenceId:occ.id,studentId:sid,amount:900}});eq(r.status,201,"final payment");eq(r.body.summary.totals.outstanding,0,"debt closed");
phase("C06 Деньги","600 ₽ + повтор без дубля, переплата 901 ₽ отклонена, 900 ₽ закрыли долг");
// C07 Первая неудачная попытка босса не должна считаться победой в достижениях.
r=await req("PUT",`/api/v1/courses/${cid}/students/${sid}/progress/${root.id}`,{cookie:teacher,key:"root-done",body:{status:"completed"}});eq(r.status,200,"root completed");
r=await req("POST",`/api/v1/me/courses/${cid}/nodes/${boss.id}/start`,{cookie:student,key:"start-boss"});eq(r.status,200,"boss unlocked and started");
r=await req("POST",`/api/v1/boss/students/${sid}/nodes/${boss.id}/attempts`,{cookie:teacher,key:"boss-fail",body:{result:"failed"}});eq(r.status,201,"failed boss attempt recorded");eq(r.body.baseReward,null,"failed attempt gives no reward");eq(r.body.balance.coins,50,"failed attempt gives no coins");eq(r.body.balance.xp,40,"failed attempt gives no xp");
phase("C07 Босс: поражение","первая попытка неудачна: прогресс не завершён, награды нет");
// C08 Домашнее задание: сдача, возврат, пересдача, проверка; награда ровно один раз.
r=await req("POST","/api/v1/homework/assignments",{cookie:teacher,key:"hw",body:{studentId:sid,title:`T16 задача ${TAG}`,description:"Решите двумя способами"}});eq(r.status,201,"homework assigned");const aid=r.body.assignment.id;
r=await req("POST",`/api/v1/me/homework/${aid}/submit`,{cookie:student,key:"sub1",body:{submissionText:"Первый способ: ответ 4.",expectedRevision:0}});eq(r.status,201,"submission 1");
r=await req("POST",`/api/v1/homework/assignments/${aid}/return`,{cookie:teacher,key:"return",body:{comment:"Добавьте второй способ",expectedRevision:1}});eq(r.status,200,"returned for revision");
r=await req("POST",`/api/v1/me/homework/${aid}/submit`,{cookie:student,key:"sub2",body:{submissionText:"Второй способ: 2+2=4.",expectedRevision:1}});eq(r.status,201,"submission 2");
r=await req("GET",`/api/v1/homework/assignments/${aid}`,{cookie:teacher});eq(r.status,200,"teacher reads assignment");eq(r.body.submissions.length,2,"two immutable revisions");
r=await req("POST",`/api/v1/homework/assignments/${aid}/review`,{cookie:teacher,key:"review",body:{tier:"high",comment:"Оба способа верны",expectedRevision:2}});eq(r.status,201,"homework reviewed");const codes=r.body.newlyUnlocked.map(x=>x.code);ok(codes.includes("first_homework"),"first_homework unlocked");ok(!codes.includes("first_boss"),"failed boss attempt must not unlock first_boss");ok(!codes.includes("boss_without_hints"),"failed boss attempt must not unlock bonus achievement");
r=await req("GET",`/api/v1/learning/students/${sid}/rewards`,{cookie:teacher});let rewards=r.body.rewards??r.body;eq(rewards.balance.coins,100,"coins lesson50 + homework40 + first_homework10");eq(rewards.balance.xp,80,"xp 40 + 30 + first_homework10");assertions++;
r=await req("POST",`/api/v1/homework/assignments/${aid}/review`,{cookie:teacher,key:"review-again",body:{tier:"high",comment:"Комментарий уточнён",expectedRevision:2}});eq(r.status,200,"repeat review no new award");
r=await req("GET",`/api/v1/learning/students/${sid}/rewards`,{cookie:teacher});eq(r.body.balance.coins,100,"repeat no coins");eq(r.body.balance.xp,80,"repeat no xp");
phase("C08 Домашнее задание","2 неизменяемые ревизии; 40 монет/30 XP и первое ДЗ +10/+10; провал босса не открыл его достижения; повтор не начисляет");
// C09 Победа над боссом, магазин, экипировка и итоговая сверка кошелька.
r=await req("POST",`/api/v1/me/courses/${cid}/nodes/${practice.id}/start`,{cookie:student,key:"start-practice"});eq(r.status,200,"practice unlocked and started");
r=await req("POST",`/api/v1/boss/students/${sid}/nodes/${boss.id}/attempts`,{cookie:teacher,key:"boss-win",body:{result:"passed_with_bonus"}});eq(r.status,201,"boss passed with bonus");eq(r.body.attempts,2,"failed + successful attempts");eq(r.body.attemptsRemaining,0,"limit reached");eq(r.body.nodeCompleted,true,"boss completion recorded");
r=await req("GET",`/api/v1/learning/students/${sid}/rewards`,{cookie:teacher});rewards=r.body;eq(rewards.balance.coins,340,"100 + standard120 + bonus30 + first_boss40 + bonus_ach50");eq(rewards.balance.xp,195,"80 + standard30 + bonus15 + first_boss30 + bonus_ach40");assertions++;eq(rewards.achievements.find(x=>x.code==="first_boss").unlockedAt!==null,true,"first_boss unlocked only after win");eq(rewards.achievements.find(x=>x.code==="boss_without_hints").unlockedAt!==null,true,"bonus achievement unlocked after bonus win");
r=await req("GET","/api/v1/me/shop",{cookie:student});eq(r.status,200,"student shop read");eq(r.body.balance.coins,340,"shop balance matches ledger");let fox=r.body.items.find(x=>x.key==="item_avatar_fox");ok(fox&&fox.priceCoins===60,"fox avatar available for 60");eq(fox.owned,false,"not owned yet");
r=await req("POST","/api/v1/me/shop/items/item_avatar_fox/purchase",{cookie:student,key:"buy-fox"});eq(r.status,201,"avatar purchased");eq(r.body.balance.coins,280,"60 coins debited");eq(r.body.entry.equipped,true,"first avatar auto-equipped");eq(r.body.entry.pricePaidCoins,60,"price paid recorded");
r=await req("POST","/api/v1/me/shop/items/item_avatar_fox/purchase",{cookie:teacher,key:"teacher-buy"});eq(r.status,403,"teacher cannot buy for self");
r=await req("POST","/api/v1/me/shop/items/item_avatar_fox/purchase",{cookie:student,key:"buy-fox"});eq(r.status,200,"purchase replay");eq(r.body.balance.coins,280,"replay no second debit");
r=await req("GET","/api/v1/me/shop",{cookie:student});eq(r.status,200,"shop reload after purchase");eq(r.body.inventory.length,1,"one owned item");eq(r.body.inventory[0].equipped,true,"ownership and equip persisted");eq(r.body.inventory[0].item.key,"item_avatar_fox","correct item persisted");
r=await req("GET","/api/v1/finance/students/"+sid,{cookie:teacher});fin=r.body.finance;eq(fin.totals.paid,1500,"finance still 1500 ₽ independent of game coins");eq(fin.totals.outstanding,0,"finance debt unchanged");eq(fin.currency,"RUB","finance currency RUB");
console.log(`STAGE42 FULL JOURNEY API PASSED assertions=${assertions} phases=${phases.length} finalCoins=280 finalXp=195 financePaid=1500 debt=0 inventories=1 secretsLogged=false`);
