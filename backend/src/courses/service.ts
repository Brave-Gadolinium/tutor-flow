import type pg from "pg";
import { HttpError } from "../http/httpError.js";
import { withTransaction } from "../db/pool.js";
import { idempotent } from "../schedule/service.js";
import { DEFAULT_REWARD_CONFIG } from "./defaults.js";
import { loadTheoryGateInfo } from "../theory/service.js";
import { UNITY_ADVENTURE_TEMPLATE } from "./unityAdventureTemplate.js";
import { PYTHON_FOUNDATIONS_TEMPLATE } from "./pythonFoundationsTemplate.js";
import { ROBLOX_STUDIO_TEMPLATE } from "./robloxStudioTemplate.js";

type Db = pg.Pool | pg.PoolClient;
export type NodeKind = "lesson"|"practice"|"checkpoint"|"boss";
export interface CourseInput { title:string; description?:string; isActive?:boolean; rewardConfig?:unknown }
export interface NodeInput { title:string; description?:string; kind:NodeKind; position:number; prerequisiteNodeIds?:string[]; requiredLevel?:number; bossConfig?:unknown }
type CourseTemplate = { title:string; description:string; nodes:ReadonlyArray<{title:string;description:string;kind:NodeKind;bossConfig?:unknown}> };
interface CourseRow { id:string; teacher_id:string; title:string; description:string; is_active:boolean; reward_config:unknown; revision:number; created_at:Date|string; updated_at:Date|string }
interface NodeRow { id:string; course_id:string; title:string; description:string; kind:NodeKind; position:number; prerequisite_node_ids:string[]; required_level:number; boss_config:unknown; revision:number; created_at:Date|string; updated_at:Date|string }
interface ProgressRow { node_id:string; status:"in_progress"|"completed"; started_at:Date|string|null; completed_at:Date|string|null; updated_at:Date|string }
const iso=(v:Date|string)=>new Date(v).toISOString();
export function teacherOnly(user:{id:string;role:string}|null){ if(!user) throw new HttpError(401,"UNAUTHENTICATED","Authentication required"); if(user.role!=="teacher") throw new HttpError(403,"FORBIDDEN","Teacher access required"); return user; }
const courseDto=(r:CourseRow,extra:Record<string,unknown>={})=>({id:r.id,title:r.title,description:r.description,isActive:r.is_active,rewardConfig:r.reward_config,revision:r.revision,createdAt:iso(r.created_at),updatedAt:iso(r.updated_at),...extra});
const nodeDto=(r:NodeRow)=>({id:r.id,courseId:r.course_id,title:r.title,description:r.description,kind:r.kind,position:r.position,prerequisiteNodeIds:r.prerequisite_node_ids,requiredLevel:r.required_level,bossConfig:r.boss_config,revision:r.revision,createdAt:iso(r.created_at),updatedAt:iso(r.updated_at)});
function tier(v:any,label:string){ if(!v||typeof v!=="object") throw new HttpError(400,"INVALID_REWARD_CONFIG",`${label}: нет конфигурации`); for(const k of ["low","standard","high"]){ if(!Number.isInteger(v[k])||v[k]<0) throw new HttpError(400,"INVALID_REWARD_CONFIG",`${label}: ${k} должно быть целым неотрицательным`); } }
export function validateRewardConfig(c:any){ for(const s of ["lesson","homework","boss"]){ tier(c?.[s],`Монеты ${s}`); tier(c?.xp?.[s],`XP ${s}`); } if(Object.keys(c).some(k=>!["lesson","homework","boss","xp"].includes(k))||Object.keys(c.xp).some(k=>!["lesson","homework","boss"].includes(k))) throw new HttpError(400,"INVALID_REWARD_CONFIG","Неизвестный раздел конфигурации наград"); return structuredClone(c); }
export function validateGraph(nodes:Pick<NodeRow,"id"|"title"|"position"|"prerequisite_node_ids"|"required_level">[]):void{
  const by=new Map(nodes.map(n=>[n.id,n])); const positions=new Set<number>(); const errors:string[]=[];
  for(const n of nodes){ if(positions.has(n.position)) errors.push(`Позиция ${n.position} занята дважды`); positions.add(n.position); if(n.required_level<1||!Number.isInteger(n.required_level)) errors.push(`Неверный уровень узла «${n.title}»`); for(const p of n.prerequisite_node_ids){ if(p===n.id||!by.has(p)) errors.push(`Недопустимый предшественник у «${n.title}»`); } }
  if(nodes.length){ const starts=nodes.filter(n=>n.prerequisite_node_ids.length===0); if(starts.length!==1) errors.push(`Стартовый узел должен быть ровно один (сейчас ${starts.length})`); }
  const seen=new Map<string,number>(); const visit=(id:string)=>{ const s=seen.get(id)??0; if(s===1){errors.push("Обнаружен цикл зависимостей");return;} if(s===2)return; seen.set(id,1); for(const p of by.get(id)?.prerequisite_node_ids??[]) if(by.has(p)) visit(p); seen.set(id,2); };
  nodes.forEach(n=>visit(n.id)); if(errors.length) throw new HttpError(400,"INVALID_COURSE_GRAPH",`Граф курса некорректен: ${[...new Set(errors)].join("; ")}`);
}
async function getOwnCourse(db:Db,teacherId:string,id:string,lock=false){ const r=await db.query<CourseRow>(`SELECT * FROM courses WHERE id=$1 AND teacher_id=$2${lock?" FOR UPDATE":""}`,[id,teacherId]); if(!r.rows[0]) throw new HttpError(404,"NOT_FOUND","Курс не найден"); return r.rows[0]; }
async function nodesOf(db:Db,courseId:string){ return (await db.query<NodeRow>("SELECT * FROM course_nodes WHERE course_id=$1 ORDER BY position",[courseId])).rows; }
export async function listCourses(db:Db,teacherId:string){
  const rows=(await db.query<CourseRow & {assigned_count:string; node_count:string}>(`SELECT c.*,(SELECT count(*) FROM course_assignments a WHERE a.course_id=c.id)::text AS assigned_count,(SELECT count(*) FROM course_nodes n WHERE n.course_id=c.id)::text AS node_count FROM courses c WHERE c.teacher_id=$1 ORDER BY c.created_at,c.id`,[teacherId])).rows;
  return rows.map(r=>courseDto(r,{assignedCount:Number(r.assigned_count),nodeCount:Number(r.node_count)}));
}
export async function getCourseDetails(db:Db,teacherId:string,id:string){ const course=await getOwnCourse(db,teacherId,id); const nodes=await nodesOf(db,id); return {course:courseDto(course),nodes:nodes.map(nodeDto)}; }
export async function createCourse(pool:pg.Pool,teacherId:string,input:CourseInput,key:string|null){ return withTransaction(pool,async client=>{ const r=await idempotent(client,teacherId,key,"t10-course-create",input,async()=>{ const title=input.title.trim(); if(!title) throw new HttpError(400,"VALIDATION_ERROR","Укажите название курса"); const reward=validateRewardConfig(input.rewardConfig??DEFAULT_REWARD_CONFIG); const q=await client.query<CourseRow>("INSERT INTO courses(teacher_id,title,description,is_active,reward_config) VALUES($1,$2,$3,$4,$5::jsonb) RETURNING *",[teacherId,title,(input.description??"").trim(),input.isActive??true,JSON.stringify(reward)]); return {status:201,body:{course:courseDto(q.rows[0])}}; }); return {...r.body,replayed:r.replayed}; }); }
async function importCourseTemplate(pool:pg.Pool,teacherId:string,key:string|null,template:CourseTemplate,templateKey:string){
  return withTransaction(pool,async client=>{
    const r=await idempotent(client,teacherId,key,"t10-course-template-import",{template:templateKey,version:1},async()=>{
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",[`course-template:${teacherId}`]);
      const existing=(await client.query<CourseRow>("SELECT * FROM courses WHERE teacher_id=$1 AND title=$2 ORDER BY created_at LIMIT 1",[teacherId,template.title])).rows[0];
      if(existing){
        const nodes=await nodesOf(client,existing.id);
        if(nodes.length!==template.nodes.length) throw new HttpError(409,"COURSE_TEMPLATE_CONFLICT","Курс с таким названием уже существует, но его структура отличается от шаблона");
        return {status:200,body:{course:courseDto(existing),nodes:nodes.map(nodeDto),reused:true}};
      }
      const courseQuery=await client.query<CourseRow>("INSERT INTO courses(teacher_id,title,description,is_active,reward_config,revision) VALUES($1,$2,$3,true,$4::jsonb,$5) RETURNING *",[teacherId,template.title,template.description,JSON.stringify(DEFAULT_REWARD_CONFIG),template.nodes.length+1]);
      const course=courseQuery.rows[0];
      const nodes:NodeRow[]=[];
      let previousId:string|null=null;
      for(const templateNode of template.nodes){
        const prerequisites: string[] = previousId ? [previousId] : [];
        const nodeQuery: pg.QueryResult<NodeRow> = await client.query<NodeRow>("INSERT INTO course_nodes(course_id,title,description,kind,position,prerequisite_node_ids,required_level,boss_config) VALUES($1,$2,$3,$4,$5,$6::uuid[],$7,$8::jsonb) RETURNING *",[course.id,templateNode.title,templateNode.description,templateNode.kind,nodes.length+1,prerequisites,1,templateNode.bossConfig?JSON.stringify(templateNode.bossConfig):null]);
        nodes.push(nodeQuery.rows[0]);
        previousId=nodeQuery.rows[0].id;
      }
      return {status:201,body:{course:courseDto(course),nodes:nodes.map(nodeDto),reused:false}};
    });
    return {...r.body,replayed:r.replayed};
  });
}
export const importUnityAdventureCourse=(pool:pg.Pool,teacherId:string,key:string|null)=>importCourseTemplate(pool,teacherId,key,UNITY_ADVENTURE_TEMPLATE,"unity-adventure");
export const importPythonFoundationsCourse=(pool:pg.Pool,teacherId:string,key:string|null)=>importCourseTemplate(pool,teacherId,key,PYTHON_FOUNDATIONS_TEMPLATE,"python-foundations");
export const importRobloxStudioCourse=(pool:pg.Pool,teacherId:string,key:string|null)=>importCourseTemplate(pool,teacherId,key,ROBLOX_STUDIO_TEMPLATE,"roblox-studio");
export async function updateCourse(pool:pg.Pool,teacherId:string,id:string,input:Partial<CourseInput>&{expectedRevision:number},key:string|null){ return withTransaction(pool,async client=>{ const r=await idempotent(client,teacherId,key,"t10-course-update",{id,...input},async()=>{ const old=await getOwnCourse(client,teacherId,id,true); if(old.revision!==input.expectedRevision) throw new HttpError(409,"VERSION_CONFLICT","Курс уже изменён; обновите данные"); const title=input.title===undefined?old.title:input.title.trim(); if(!title) throw new HttpError(400,"VALIDATION_ERROR","Укажите название курса"); const reward=input.rewardConfig===undefined?old.reward_config:validateRewardConfig(input.rewardConfig); const q=await client.query<CourseRow>("UPDATE courses SET title=$2,description=$3,is_active=$4,reward_config=$5::jsonb,revision=revision+1,updated_at=now() WHERE id=$1 RETURNING *",[id,title,input.description===undefined?old.description:input.description.trim(),input.isActive??old.is_active,JSON.stringify(reward)]); return {status:200,body:{course:courseDto(q.rows[0])}}; }); return {...r.body,replayed:r.replayed}; }); }
export async function createNode(pool:pg.Pool,teacherId:string,courseId:string,input:NodeInput,key:string|null){ return withTransaction(pool,async client=>{ const r=await idempotent(client,teacherId,key,"t10-node-create",{courseId,...input},async()=>{ await getOwnCourse(client,teacherId,courseId,true); const title=input.title.trim(); if(!title) throw new HttpError(400,"VALIDATION_ERROR","Укажите название узла"); const existing=await nodesOf(client,courseId); const prereqs=[...new Set(input.prerequisiteNodeIds??[])]; const candidate=[...existing,{id:"00000000-0000-4000-8000-000000000000",title,position:input.position,prerequisite_node_ids:prereqs,required_level:input.requiredLevel??1}]; validateGraph(candidate); const boss:any=input.kind==="boss"?(input.bossConfig??{attemptsAllowed:null,reward:DEFAULT_REWARD_CONFIG.boss,xp:DEFAULT_REWARD_CONFIG.xp.boss,topics:[],requirements:[],preparation:[]}):null; if(boss){ if(boss.attemptsAllowed!==null&&boss.attemptsAllowed!==undefined&&(!Number.isInteger(boss.attemptsAllowed)||boss.attemptsAllowed<1)) throw new HttpError(400,"VALIDATION_ERROR","Лимит попыток босса должен быть положительным целым или null"); tier(boss.reward,"Награда босса"); tier(boss.xp,"XP босса"); } const q=await client.query<NodeRow>("INSERT INTO course_nodes(course_id,title,description,kind,position,prerequisite_node_ids,required_level,boss_config) VALUES($1,$2,$3,$4,$5,$6::uuid[],$7,$8::jsonb) RETURNING *",[courseId,title,(input.description??"").trim(),input.kind,input.position,prereqs,input.requiredLevel??1,boss?JSON.stringify(boss):null]); await client.query("UPDATE courses SET revision=revision+1,updated_at=now() WHERE id=$1",[courseId]); return {status:201,body:{node:nodeDto(q.rows[0])}}; }); return {...r.body,replayed:r.replayed}; }); }
export async function updateNode(pool:pg.Pool,teacherId:string,courseId:string,nodeId:string,input:Partial<NodeInput>&{expectedRevision:number},key:string|null){ return withTransaction(pool,async client=>{ const r=await idempotent(client,teacherId,key,"t10-node-update",{courseId,nodeId,...input},async()=>{ await getOwnCourse(client,teacherId,courseId,true); const existing=await nodesOf(client,courseId); const old=existing.find(n=>n.id===nodeId); if(!old) throw new HttpError(404,"NOT_FOUND","Узел не найден"); if(old.revision!==input.expectedRevision) throw new HttpError(409,"VERSION_CONFLICT","Узел уже изменён; обновите данные"); const next:NodeRow={...old,title:input.title===undefined?old.title:input.title.trim(),description:input.description===undefined?old.description:input.description.trim(),kind:input.kind??old.kind,position:input.position??old.position,prerequisite_node_ids:input.prerequisiteNodeIds===undefined?old.prerequisite_node_ids:[...new Set(input.prerequisiteNodeIds)],required_level:input.requiredLevel??old.required_level,boss_config:input.bossConfig===undefined?old.boss_config:input.bossConfig}; if(!next.title) throw new HttpError(400,"VALIDATION_ERROR","Укажите название узла"); validateGraph(existing.map(n=>n.id===nodeId?next:n)); const q=await client.query<NodeRow>("UPDATE course_nodes SET title=$3,description=$4,kind=$5,position=$6,prerequisite_node_ids=$7::uuid[],required_level=$8,boss_config=$9::jsonb,revision=revision+1,updated_at=now() WHERE id=$1 AND course_id=$2 RETURNING *",[nodeId,courseId,next.title,next.description,next.kind,next.position,next.prerequisite_node_ids,next.required_level,next.boss_config?JSON.stringify(next.boss_config):null]); await client.query("UPDATE courses SET revision=revision+1,updated_at=now() WHERE id=$1",[courseId]); return {status:200,body:{node:nodeDto(q.rows[0])}}; }); return {...r.body,replayed:r.replayed}; }); }
export async function listAssigned(db:Db,teacherId:string,courseId:string){ await getOwnCourse(db,teacherId,courseId); const rows=(await db.query<{id:string;name:string}>("SELECT p.id,p.name FROM course_assignments a JOIN student_profiles p ON p.id=a.student_id WHERE a.course_id=$1 AND a.teacher_id=$2 ORDER BY p.name",[courseId,teacherId])).rows; const students=[]; for(const r of rows){ students.push({id:r.id,name:r.name,view:await studentCourseView(db,r.id,courseId,defaultRewardSummaryReader,true)}); } return {students}; }
export async function assignCourse(pool:pg.Pool,teacherId:string,courseId:string,studentId:string,input:{expectedRevision:number},key:string|null){ return withTransaction(pool,async client=>{ const r=await idempotent(client,teacherId,key,"t10-assign",{courseId,studentId,...input},async()=>{ const course=await getOwnCourse(client,teacherId,courseId,true); if(!course.is_active) throw new HttpError(409,"COURSE_INACTIVE","Неактивный курс нельзя назначить"); if(course.revision!==input.expectedRevision) throw new HttpError(409,"VERSION_CONFLICT","Курс уже изменён; обновите данные"); const s=await client.query("SELECT id FROM student_profiles WHERE id=$1 AND teacher_id=$2",[studentId,teacherId]); if(!s.rows[0]) throw new HttpError(404,"NOT_FOUND","Ученик не найден"); await client.query("INSERT INTO course_assignments(student_id,teacher_id,course_id) VALUES($1,$2,$3) ON CONFLICT(student_id) DO UPDATE SET teacher_id=EXCLUDED.teacher_id,course_id=EXCLUDED.course_id,updated_at=now()",[studentId,teacherId,courseId]); return {status:200,body:{assignment:{studentId,courseId,assignedAt:new Date().toISOString()}}}; }); return {...r.body,replayed:r.replayed}; }); }
export interface RewardSummaryReader { getLevel(studentId:string,db?:Db):Promise<number>; }
/** В T10 ledger ещё не подключён: явный стартовый адаптер. T12 заменит его серверной реализацией без изменения контракта. */
export const defaultRewardSummaryReader:RewardSummaryReader={ async getLevel(studentId,db){ if(!db) return 1; const r=await db.query<{xp:string}>("SELECT COALESCE(sum(amount) FILTER (WHERE reward_kind='xp' AND reversal_of_id IS NULL),0)::text AS xp FROM learning_reward_transactions WHERE student_id=$1",[studentId]); let xp=Math.max(0,Math.floor(Number(r.rows[0]?.xp??0))),level=1; while(xp>=100*level*(level+1)/2) level++; return level; } };
export async function studentCourses(db:Db,studentProfileId:string,reader:RewardSummaryReader=defaultRewardSummaryReader){ const r=await db.query<CourseRow>("SELECT c.* FROM courses c JOIN course_assignments a ON a.course_id=c.id WHERE a.student_id=$1 AND c.is_active=true",[studentProfileId]); if(!r.rows[0]) return {current:null}; const c=r.rows[0]; return {current:await studentCourseView(db,studentProfileId,c.id,reader)}; }
export async function studentCourseView(db:Db,studentProfileId:string,courseId:string,reader:RewardSummaryReader=defaultRewardSummaryReader,allowInactive=false){
  const r=await db.query<CourseRow>("SELECT c.* FROM courses c JOIN course_assignments a ON a.course_id=c.id WHERE a.student_id=$1 AND c.id=$2 AND (c.is_active=true OR $3::boolean=true) AND a.teacher_id=c.teacher_id",[studentProfileId,courseId,allowInactive]);
  const c=r.rows[0]; if(!c) throw new HttpError(404,"NOT_FOUND","Курс не найден");
  const nodes=await nodesOf(db,c.id);
  const pr=(await db.query<ProgressRow>("SELECT node_id,status,started_at,completed_at,updated_at FROM course_node_progress WHERE student_id=$1 AND node_id=ANY($2::uuid[])",[studentProfileId,nodes.map(n=>n.id)])).rows;
  const level=await reader.getLevel(studentProfileId,db);
  const pm=new Map(pr.map(p=>[p.node_id,p]));
  // F05: если у предшествующего узла есть опубликованный обязательный мини-тест, узел закрыт до успешного прохождения теста.
  const theory=await loadTheoryGateInfo(db,studentProfileId,c.id,nodes.map(n=>n.id));
  const statuses:Record<string,string>={};
  for(const n of nodes){
    const p=pm.get(n.id);
    const academicEligible=n.prerequisite_node_ids.every(id=>pm.get(id)?.status==="completed")&&level>=n.required_level;
    const theoryBlocked=academicEligible&&n.prerequisite_node_ids.some(id=>{ const g=theory.get(id); return Boolean(g&&g.gatingActive&&!g.testPassed); });
    const eligible=academicEligible&&!theoryBlocked;
    if(p?.status==="completed") statuses[n.id]="completed"; else if(!eligible) statuses[n.id]="locked"; else statuses[n.id]=p?.status==="in_progress"?"in_progress":"available";
  }
  return {course:courseDto(c),nodes:nodes.map(n=>{
    const g=theory.get(n.id);
    const p=pm.get(n.id);
    return {...nodeDto(n),status:statuses[n.id],progress:p?{status:p.status,startedAt:p.started_at?iso(p.started_at):null,completedAt:p.completed_at?iso(p.completed_at):null}:null,
      ...(g?{theory:{materialId:g.materialId,isPublished:g.isPublished,requiredForProgression:g.requiredForProgression,testPassed:g.testPassed,passedAt:g.passedAt,attemptsCount:g.attemptsCount,gatingActive:g.gatingActive}}:{})};
  }),level,completedCount:nodes.filter(n=>statuses[n.id]==="completed").length,total:nodes.length};
}
async function resolveAssignment(client:pg.PoolClient,studentProfileId:string,courseId:string,lock=false){ const a=(await client.query<{teacher_id:string;course_id:string}>("SELECT a.teacher_id,a.course_id FROM course_assignments a JOIN courses c ON c.id=a.course_id WHERE a.student_id=$1 AND a.course_id=$2 AND c.teacher_id=a.teacher_id AND c.is_active=true FOR UPDATE OF a",[studentProfileId,courseId])).rows[0]; if(!a) throw new HttpError(404,"NOT_FOUND","Курс не назначен ученику"); return a; }
export async function startNode(pool:pg.Pool,studentProfileId:string,courseId:string,nodeId:string,key:string|null){
  return withTransaction(pool,async client=>{
    const owner=await client.query<{user_id:string|null}>("SELECT user_id FROM student_profiles WHERE id=$1",[studentProfileId]);
    if(!owner.rows[0]?.user_id) throw new HttpError(403,"FORBIDDEN","У ученика нет собственной учётной записи");
    const view=await studentCourseView(client,studentProfileId,courseId);
    const n=view.nodes.find(n=>n.id===nodeId);
    if(!n) throw new HttpError(404,"NOT_FOUND","Узел не найден");
    const r=await idempotent(client,owner.rows[0].user_id,key,"t10-node-start",{courseId,nodeId},async()=>{
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",[`course-progress:${studentProfileId}`]);
      const cur=await studentCourseView(client,studentProfileId,courseId);
      const node=cur.nodes.find(n=>n.id===nodeId)!;
      if(node.status==="locked"){
        // F05: различаем академическую блокировку и не пройденный обязательный тест предшествующего узла.
        const prereqsDone=node.prerequisiteNodeIds.every(id=>cur.nodes.find(x=>x.id===id)?.status==="completed");
        if(prereqsDone&&cur.level>=node.requiredLevel) throw new HttpError(409,"THEORY_TEST_REQUIRED","Сначала пройдите обязательный тест предшествующего узла");
        throw new HttpError(409,"NODE_LOCKED","Узел заблокирован: сначала пройдите предшествующие узлы");
      }
      if(node.status==="completed"||node.status==="in_progress") return {status:200,body:{node}};
      await client.query("INSERT INTO course_node_progress(student_id,node_id,status,started_at) VALUES($1,$2,'in_progress',now()) ON CONFLICT(student_id,node_id) DO NOTHING",[studentProfileId,nodeId]);
      const next=(await studentCourseView(client,studentProfileId,courseId)).nodes.find(n=>n.id===nodeId)!;
      return {status:200,body:{node:next}};
    });
    return {...r,replayed:r.replayed};
  });
}
export async function setTeacherProgress(pool:pg.Pool,teacherId:string,courseId:string,studentProfileId:string,nodeId:string,input:{status:"in_progress"|"completed"|"reset"},key:string|null){ return withTransaction(pool,async client=>{ await getOwnCourse(client,teacherId,courseId,true); const s=await client.query("SELECT id FROM student_profiles WHERE id=$1 AND teacher_id=$2",[studentProfileId,teacherId]); if(!s.rows[0]) throw new HttpError(404,"NOT_FOUND","Ученик не найден"); const a=await client.query("SELECT 1 FROM course_assignments WHERE student_id=$1 AND course_id=$2 AND teacher_id=$3",[studentProfileId,courseId,teacherId]); if(!a.rows[0]) throw new HttpError(409,"NOT_ASSIGNED","Сначала назначьте курс ученику"); const r=await idempotent(client,teacherId,key,"t10-progress",{courseId,studentId:studentProfileId,nodeId,...input},async()=>{ await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",[`course-progress:${studentProfileId}`]); const cur=await studentCourseView(client,studentProfileId,courseId); const node=cur.nodes.find(n=>n.id===nodeId); if(!node) throw new HttpError(404,"NOT_FOUND","Узел не найден"); if(input.status==="in_progress"){ if(node.status==="locked") throw new HttpError(409,"NODE_LOCKED","Узел заблокирован"); if(node.status==="completed") throw new HttpError(409,"NODE_COMPLETED","Пройденный узел нельзя вернуть в процесс"); await client.query("INSERT INTO course_node_progress(student_id,node_id,status,started_at) VALUES($1,$2,'in_progress',now()) ON CONFLICT(student_id,node_id) DO UPDATE SET status='in_progress',updated_at=now()",[studentProfileId,nodeId]); } else if(input.status==="completed"){ if(node.status==="locked") throw new HttpError(409,"NODE_LOCKED","Нельзя завершить заблокированный узел"); await client.query("INSERT INTO course_node_progress(student_id,node_id,status,started_at,completed_at) VALUES($1,$2,'completed',now(),now()) ON CONFLICT(student_id,node_id) DO UPDATE SET status='completed',started_at=COALESCE(course_node_progress.started_at,now()),completed_at=COALESCE(course_node_progress.completed_at,now()),updated_at=now()",[studentProfileId,nodeId]); } else { await client.query("DELETE FROM course_node_progress WHERE student_id=$1 AND node_id=$2",[studentProfileId,nodeId]); } return {status:200,body:{view:await studentCourseView(client,studentProfileId,courseId)}}; }); return {...r,replayed:r.replayed}; }); }
