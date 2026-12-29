// T16: явная связь занятия с узлом собственного курса (API на изолированной synthetic БД).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
const BASE=process.env.TUTOR_API_URL??"http://127.0.0.1:3101";
const cred=JSON.parse(readFileSync(".tmp/stage44-cred.json","utf8"));
let assertions=0; const check=(c,m)=>{assert.ok(c,m);assertions++}; const eq=(a,b,m)=>{assert.deepEqual(a,b,m);assertions++};
async function req(method,path,{cookie,body,key}={}){const headers={};if(cookie)headers.Cookie=cookie;if(body!==undefined)headers["Content-Type"]="application/json";if(key)headers["x-idempotency-key"]=key;const res=await fetch(BASE+path,{method,headers,body:body!==undefined?JSON.stringify(body):undefined});const text=await res.text();let data;try{data=text?JSON.parse(text):null}catch{data=text}const sc=res.headers.getSetCookie?.()[0]??res.headers.get("set-cookie");return{status:res.status,body:data,cookie:sc?sc.split(";")[0]:null}}
const login=await req("POST","/api/v1/auth/login",{body:{email:cred.email,password:cred.password}});eq(login.status,200,"teacher login");const teacher=login.cookie;
const suffix=randomUUID().slice(0,8);
const st=await req("POST","/api/v1/students",{cookie:teacher,body:{name:`Связь занятия ${suffix}`,contacts:"@link",defaultHourlyRate:1200,invitationEmail:`stage44.st.${suffix}@example.test`}});eq(st.status,201,"student created");const sid=st.body.student.id;
const token=new URL("http://x"+st.body.invitation.path).searchParams.get("token");const join=await req("POST","/api/v1/auth/accept-invite",{body:{token,password:`Link-${randomUUID()}-Pass!`}});eq(join.status,200,"student joined");const student=join.cookie;
const course=await req("POST","/api/v1/courses",{cookie:teacher,key:`s44-c-${suffix}`,body:{title:`Курс связи ${suffix}`,description:"Синтетика"}});eq(course.status,201,"course created");const cid=course.body.course.id;
async function node(key,title,position,prereq=[]){const r=await req("POST",`/api/v1/courses/${cid}/nodes`,{cookie:teacher,key:`s44-n-${suffix}-${key}`,body:{title,kind:"lesson",position,requiredLevel:1,prerequisiteNodeIds:prereq}});if(r.status!==201)console.error(JSON.stringify(r.body));eq(r.status,201,"node created");return r.body.node}
const n1=await node("a","Урок связи A",1);const n2=await node("b","Урок связи B",2,[n1.id]);
const make=(key,extra={})=>req("POST","/api/v1/schedule/one-off",{cookie:teacher,key:`s44-o-${suffix}-${key}`,body:{title:`Занятие связи ${key}`,startsAt:"2027-03-10T12:00:00.000Z",durationMin:60,status:"scheduled",participants:[{studentId:sid,finalPrice:1500}],...extra}});
let r=await make("ok",{courseNodeId:n1.id});eq(r.status,201,"one-off with own node");let occ=r.body.occurrence;eq(occ.courseNodeId,n1.id,"node stored");eq(occ.courseNodeTitle,"Урок связи A","node title returned");
r=await req("GET","/api/v1/me/learning",{cookie:student});eq(r.status,200,"student sees schedule");let mine=r.body.lessons.find(x=>x.id===occ.id);check(Boolean(mine),"own lesson listed");eq(mine.courseNodeId,n1.id,"student sees course node link");
r=await req("GET","/api/v1/students",{cookie:teacher});const pg=await import("pg");const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});const other=await pool.query("SELECT n.id FROM course_nodes n JOIN courses c ON c.id=n.course_id WHERE c.teacher_id <> (SELECT teacher_id FROM schedule_occurrences WHERE id=$1) LIMIT 1",[occ.id]);if(other.rows[0]){r=await make("foreign",{courseNodeId:other.rows[0].id});eq(r.status,400,"node from foreign/unknown course rejected");}
eq((await pool.query("SELECT count(*)::int n FROM schedule_occurrences WHERE id=$1 AND course_node_id=$2",[occ.id,n1.id])).rows[0].n,1,"persisted SQL link");
const patch=(body,key,expectedVersion=1)=>req("PATCH",`/api/v1/schedule/occurrences/${occ.id}`,{cookie:teacher,key:`s44-p-${suffix}-${key}`,body:{title:occ.title,startsAt:occ.startsAt,durationMin:60,notes:"",status:"scheduled",participants:[{studentId:sid,finalPrice:1500}],expectedVersion,...body}});
r=await patch({courseNodeId:n2.id},"relink");eq(r.status,200,"relink patched");eq(r.body.occurrence.courseNodeId,n2.id,"relinked to B");eq(r.body.occurrence.courseNodeTitle,"Урок связи B","B title returned");
r=await patch({courseNodeId:n1.id},"relink",1);eq(r.status,409,"stale version rejected");check((await pool.query("SELECT course_node_id FROM schedule_occurrences WHERE id=$1",[occ.id])).rows[0].course_node_id===n2.id,"stale left B intact");
r=await patch({courseNodeId:n1.id},"back",2);eq(r.status,200,"OA concurrent due separate key"); // replay-like second edit to A
// One-off without node must remain nullable and default null.
r=await make("none",{status:"completed"});eq(r.status,201,"lesson without node");eq(r.body.occurrence.courseNodeId??null,null,"no link by default");
await pool.end();console.log(`STAGE44 LESSON COURSE LINK API PASSED assertions=${assertions} courseNodeId=${n1.id}`);
