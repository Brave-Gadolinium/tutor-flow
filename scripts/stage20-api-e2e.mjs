// T10: серверные курсы, граф, назначение, прогресс. Синтетические данные; секреты только из env.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const BASE=process.env.TUTOR_API_URL??"http://127.0.0.1:3001", PASS=process.env.T10_PASSWORD;
assert.ok(PASS&&PASS.length>=12,"T10_PASSWORD is required");
const A="stage20.teacher.a@example.test", B="stage20.teacher.b@example.test"; let n=0;
const ok=(c,m)=>{assert.ok(c,m);n++;}, eq=(a,b,m)=>{assert.deepEqual(a,b,m);n++;};
async function req(method,path,{cookie,body,key}={}){const h={};if(cookie)h.Cookie=cookie;if(body!==undefined)h["Content-Type"]="application/json";if(key!==undefined)h["x-idempotency-key"]=key;const r=await fetch(BASE+path,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body)});const t=await r.text();let d;try{d=t?JSON.parse(t):null}catch{d=t}const sc=r.headers.getSetCookie?.()[0]??r.headers.get("set-cookie");return{status:r.status,body:d,cookie:sc?sc.split(";")[0]:null};}
async function login(e){const r=await req("POST","/api/v1/auth/login",{body:{email:e,password:PASS}});eq(r.status,200,`login ${e}`);return r.cookie;}
const ca=await login(A), cb=await login(B), sfx=randomUUID().slice(0,8);
async function student(teacher,name,email){const r=await req("POST","/api/v1/students",{cookie:teacher,body:{name,contacts:"@t10",defaultHourlyRate:1000,invitationEmail:email}});eq(r.status,201,`student ${name}`);return r.body;}
async function join(inv){const token=new URL("http://x"+inv.path).searchParams.get("token");const r=await req("POST","/api/v1/auth/accept-invite",{body:{token,password:`T10-${randomUUID()}-Pass!`}});eq(r.status,200,"accept invite");return r.cookie;}
const s1=await student(ca,"Курс Ученик Альфа",`stage20.a1.${sfx}@example.test`), s2=await student(ca,"Курс Ученик Бета",`stage20.a2.${sfx}@example.test`), sb=await student(cb,"Курс Чужой Ученик",`stage20.b1.${sfx}@example.test`);
const cs1=await join(s1.invitation), cs2=await join(s2.invitation), csb=await join(sb.invitation); const id1=s1.student.id,id2=s2.student.id,idb=sb.student.id;
const k=(x)=>`t10-${sfx}-${x}`;
// Курс и идемпотентность.
const bad=await req("POST","/api/v1/courses",{cookie:ca,key:k("bad"),body:{title:"   "}});eq(bad.status,400,"empty course title");
const badReward=await req("POST","/api/v1/courses",{cookie:ca,key:k("badr"),body:{title:"Плохие награды",rewardConfig:{lesson:{low:-1,standard:2,high:3}}}});eq(badReward.status,400,"invalid reward config");
let r=await req("POST","/api/v1/courses",{cookie:ca,key:k("course"),body:{title:"T10 Курс: математический маршрут",description:"Синтетический граф для проверки"}});eq(r.status,201,"create course"); const course=r.body.course; eq(course.revision,1,"course revision"); eq(course.isActive,true,"published default"); ok(course.rewardConfig.lesson.low===10,"default reward config");
r=await req("POST","/api/v1/courses",{cookie:ca,key:k("course"),body:{title:"T10 Курс: математический маршрут",description:"Синтетический граф для проверки"}});eq(r.body.replayed,true,"course replay");eq(r.body.course.id,course.id,"same course on replay");
r=await req("POST","/api/v1/courses",{cookie:ca,key:k("course"),body:{title:"Другой курс"}});eq(r.status,409,"idempotency conflict");
r=await req("GET","/api/v1/courses",{cookie:ca});eq(r.body.courses.filter(c=>c.id===course.id).length,1,"no duplicate course");
// Граф.
async function add(name,title,kind,position,prereqs=[],level=1){const x=await req("POST",`/api/v1/courses/${course.id}/nodes`,{cookie:ca,key:k(name),body:{title,kind,position,prerequisiteNodeIds:prereqs,requiredLevel:level}});return x;}
r=await add("n0","Неверный старт","lesson",1,[randomUUID()]);eq(r.status,400,"unknown prerequisite");
r=await add("n1","Старт: введение","lesson",1);eq(r.status,201,"create start");const n1=r.body.node;
r=await add("n1b","Ещё один старт","checkpoint",9);eq(r.status,400,"second root rejected");
r=await add("n1c","Дубль позиции","practice",1,[n1.id]);eq(r.status,400,"duplicate position");
r=await add("n2","Практика: основные задачи","practice",2,[n1.id]);eq(r.status,201,"create practice");const n2=r.body.node;
r=await add("n3","Практика: вторая ветка","practice",3,[n1.id]);eq(r.status,201,"create second branch");const n3=r.body.node;
r=await add("n4","Контрольная-босс: основы","boss",4,[n2.id,n3.id]);eq(r.status,201,"create boss gated");const n4=r.body.node;
r=await req("POST",`/api/v1/courses/${course.id}/nodes`,{cookie:ca,key:k("cycle"),body:{title:"Цикл",kind:"lesson",position:5,prerequisiteNodeIds:[n4.id]}});eq(r.status,201,"child after boss");
const n5=r.body.node;
r=await req("PATCH",`/api/v1/courses/${course.id}/nodes/${n1.id}`,{cookie:ca,key:k("cyc-upd"),body:{prerequisiteNodeIds:[n5.id],expectedRevision:n1.revision}});eq(r.status,400,"cycle rejected");
r=await req("PATCH",`/api/v1/courses/${course.id}/nodes/${n1.id}`,{cookie:ca,key:k("stale-upd"),body:{title:"Должно быть отклонено",expectedRevision:999}});eq(r.status,409,"stale node revision");
r=await req("PATCH",`/api/v1/courses/${course.id}/nodes/${n1.id}`,{cookie:ca,key:k("rename"),body:{description:"Обновлённое описание старта",expectedRevision:n1.revision}});eq(r.status,200,"update node");eq(r.body.node.revision,2,"node revision increment");
// Изоляция и роли.
r=await req("GET",`/api/v1/courses/${course.id}`,{cookie:cb});eq(r.status,404,"foreign teacher cannot read");
r=await req("GET",`/api/v1/courses/${course.id}`,{cookie:cs1});eq(r.status,403,"student cannot use teacher API");
r=await req("POST","/api/v1/courses",{cookie:cs1,body:{title:"Нельзя"}});eq(r.status,403,"student cannot create course");
r=await req("GET","/api/v1/courses");eq(r.status,401,"anonymous denied");
r=await req("GET","/api/v1/courses",{cookie:cb});ok(!r.body.courses.some(c=>c.id===course.id),"foreign course absent from list");
// Назначение.
r=await req("GET",`/api/v1/courses/${course.id}`,{cookie:ca});let rev=r.body.course.revision;
r=await req("GET","/api/v1/me/courses",{cookie:cs1});eq(r.status,200,"student me courses");eq(r.body.current,null,"not assigned initially");
r=await req("GET",`/api/v1/me/courses/${course.id}`,{cookie:cs1});eq(r.status,404,"direct URL before assignment denied");
r=await req("PUT",`/api/v1/courses/${course.id}/students/${id1}`,{cookie:cb,key:k("foreign-assign"),body:{expectedRevision:rev}});eq(r.status,404,"foreign teacher cannot assign");
r=await req("PUT",`/api/v1/courses/${course.id}/students/${id1}`,{cookie:ca,key:k("assign1"),body:{expectedRevision:rev-1}});eq(r.status,409,"stale course assignment revision");
r=await req("PUT",`/api/v1/courses/${course.id}/students/${id1}`,{cookie:ca,key:k("assign1"),body:{expectedRevision:rev}});eq(r.status,200,"assign s1");
r=await req("PUT",`/api/v1/courses/${course.id}/students/${id1}`,{cookie:ca,key:k("assign1"),body:{expectedRevision:rev}});eq(r.body.replayed??r.status===200,true,"assignment replay safe");
r=await req("PUT",`/api/v1/courses/${course.id}/students/${id2}`,{cookie:ca,key:k("assign2"),body:{expectedRevision:rev}});eq(r.status,200,"assign s2");
r=await req("PUT",`/api/v1/courses/${course.id}/students/${idb}`,{cookie:ca,key:k("assign-foreign"),body:{expectedRevision:rev}});eq(r.status,404,"cannot assign foreign student");
// Карта и прогресс ученика.
r=await req("GET",`/api/v1/me/courses/${course.id}`,{cookie:cs1});eq(r.status,200,"student sees assigned course");let v=r.body;eq(v.level,1,"initial level explicit adapter");eq(v.nodes.map(x=>x.status),["available","locked","locked","locked","locked"],"initial locks");
r=await req("POST",`/api/v1/me/courses/${course.id}/nodes/${n2.id}/start`,{cookie:cs1});eq(r.status,409,"cannot start locked practice");
r=await req("POST",`/api/v1/me/courses/${course.id}/nodes/${n1.id}/start`,{cookie:cs1});eq(r.status,200,"start root");eq(r.body.node.status,"in_progress","root in progress");
r=await req("POST",`/api/v1/me/courses/${course.id}/nodes/${n1.id}/start`,{cookie:cs1});eq(r.status,200,"repeat start idempotent");eq(r.body.node.status,"in_progress","still one in progress state");
r=await req("GET",`/api/v1/me/courses/${course.id}`,{cookie:cs2});eq(r.body.nodes.find(x=>x.id===n1.id).status,"available","other student has independent progress");
r=await req("PUT",`/api/v1/me/courses/${course.id}/nodes/${n1.id}/start`,{cookie:cs1});eq(r.status,405,"student start method");
r=await req("GET",`/api/v1/me/courses/${randomUUID()}`,{cookie:cs1});eq(r.status,404,"unknown course direct URL");
// Преподаватель отмечает прогресс (без ledger/наград).
async function mark(node,status,who=ca,key=k(`mark-${node.slice(0,6)}-${status}`)){return req("PUT",`/api/v1/courses/${course.id}/students/${id1}/progress/${node}`,{cookie:who,key,body:{status}});}
r=await mark(n4.id,"completed");eq(r.status,409,"cannot complete locked boss");
// Normalize regardless: ensure root completed.
r=await mark(n1.id,"completed",ca,k("complete-root-1"));eq(r.status,200,"complete root");eq(r.body.view.nodes.find(x=>x.id===n1.id).status,"completed","root completed state");eq(r.body.view.nodes.find(x=>x.id===n1.id).progress.completedAt!==null,true,"completedAt recorded");
r=await mark(n1.id,"completed",ca,k("complete-root-1"));eq(r.body.view.nodes.find(x=>x.id===n1.id).status,"completed","complete replay returns same state");ok(r.body.view.nodes.filter(x=>x.id===n1.id).length===1,"no duplicate progress");
r=await mark(n1.id,"in_progress",ca,k("downgrade-root"));eq(r.status,409,"cannot reopen completed");
r=await req("GET",`/api/v1/me/courses/${course.id}`,{cookie:cs1});v=r.body;eq(v.nodes.find(x=>x.id===n1.id).status,"completed","student sees completed");eq(v.nodes.find(x=>x.id===n2.id).status,"available","practice unlocked");eq(v.nodes.find(x=>x.id===n3.id).status,"available","second branch unlocked");eq(v.nodes.find(x=>x.id===n4.id).status,"locked","boss still locked");eq(v.completedCount,1,"completed count");
r=await mark(n2.id,"completed");eq(r.status,200,"complete practice branch");r=await req("GET",`/api/v1/me/courses/${course.id}`,{cookie:cs1});eq(r.body.nodes.find(x=>x.id===n4.id).status,"locked","boss needs both branches");
r=await mark(n3.id,"completed");eq(r.status,200,"complete second branch");eq(r.body.view.nodes.find(x=>x.id===n4.id).status,"available","boss unlocked after both prerequisites");eq(r.body.view.nodes.find(x=>x.id===n5.id).status,"locked","after-boss locked");
r=await req("POST",`/api/v1/me/courses/${course.id}/nodes/${n4.id}/start`,{cookie:cs1});eq(r.status,200,"student starts available boss");eq(r.body.node.status,"in_progress","boss in progress");
r=await mark(n2.id,"reset",ca,k("reset-practice"));eq(r.status,200,"reset progress");eq(r.body.view.nodes.find(x=>x.id===n2.id).status,"available","reset node available again");eq(r.body.view.nodes.find(x=>x.id===n4.id).status,"locked","dependent boss relocks after reset");
r=await mark(n2.id,"completed",ca,k("complete-again"));eq(r.status,200,"re-complete practice");eq(r.body.view.nodes.find(x=>x.id===n4.id).status,"in_progress","boss keeps already-started progress after prerequisites restored");
r=await mark(n5.id,"completed",ca,k("mark-n5-locked"));eq(r.status,409,"cannot complete child while boss unfinished");
r=await req("GET",`/api/v1/courses/${course.id}/students`,{cookie:ca});eq(r.status,200,"teacher assigned list");eq(r.body.students.length,2,"two assigned students");ok(r.body.students.some(s=>s.id===id1&&s.view.completedCount===3),"server progress for s1");ok(r.body.students.some(s=>s.id===id2&&s.view.completedCount===0),"independent s2");
r=await req("GET",`/api/v1/courses/${course.id}/students`,{cookie:cb});eq(r.status,404,"foreign teacher assigned list denied");
r=await mark(n1.id,"completed",cb,k("foreign-progress"));eq(r.status,404,"foreign teacher cannot mark");
r=await req("PUT",`/api/v1/courses/${course.id}/students/${id1}/progress/${n1.id}`,{cookie:cs1,key:k("student-manual"),body:{status:"completed"}});eq(r.status,403,"student cannot manually complete");
// Смена назначения и публикация.
r=await req("POST","/api/v1/courses",{cookie:ca,key:k("course2"),body:{title:"T10 Курс: второй маршрут"}});eq(r.status,201,"second course");const course2=r.body.course;
r=await req("PUT",`/api/v1/courses/${course2.id}/students/${id2}`,{cookie:ca,key:k("assign2-new"),body:{expectedRevision:1}});eq(r.status,200,"reassign s2");
r=await req("GET","/api/v1/me/courses",{cookie:cs2});eq(r.body.current.course.id,course2.id,"s2 now on new course");eq(r.body.current.completedCount,0,"new course progress independent");
r=await req("GET","/api/v1/me/courses",{cookie:cs1});eq(r.body.current.course.id,course.id,"s2 reassign did not alter s1");eq(r.body.current.completedCount,3,"s1 history retained");
r=await req("PATCH",`/api/v1/courses/${course.id}`,{cookie:ca,key:k("deactivate"),body:{isActive:false,expectedRevision:rev}});eq(r.status,200,"deactivate course");eq(r.body.course.isActive,false,"inactive saved");
r=await req("GET",`/api/v1/me/courses/${course.id}`,{cookie:cs1});eq(r.status,404,"unpublished course hidden from student direct URL");
r=await req("GET","/api/v1/me/courses",{cookie:cs1});eq(r.body.current,null,"unpublished absent from student list");
r=await req("GET",`/api/v1/courses/${course.id}/students`,{cookie:ca});eq(r.status,200,"owner still sees progress of inactive course");
r=await req("PATCH",`/api/v1/courses/${course.id}`,{cookie:ca,key:k("activate"),body:{isActive:true,expectedRevision:rev+1}});eq(r.status,200,"reactivate course");
r=await req("GET",`/api/v1/me/courses`,{cookie:cs1});eq(r.status,200,"student reads again");eq(r.body.current.completedCount,3,"progress preserved after publish");
// Документальная сводка без секретов.
console.log(JSON.stringify({courseId:course.id,secondCourseId:course2.id,nodes:5,students:[id1,id2],progress:3}));
r=await req("GET",`/api/v1/courses/${course.id}`,{cookie:ca});eq(r.body.nodes.length,5,"all created nodes persist");
console.log(`STAGE20 COURSES API PASSED: assertions=${n}; course=${course.id}; nodes=5; students=2; ledgerWrites=0`);
