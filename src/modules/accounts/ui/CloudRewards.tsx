import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Alert, Button, Card, Spinner, StateMessage } from "../../../shared/design";
import { cloudApi, cloudErrorMessage, type CloudAttendanceStatus, type CloudOccurrence, type CloudRewardAchievement, type CloudRewardBalance, type CloudRewardTransaction, type CloudStudent } from "../api/client";
import { CloudGate } from "./CloudWorkspace";
import { ShowMoreButton, useVisibleItems } from "./ShowMore";
import { AdventurePageHead } from "./AdventurePageHead";
import { StudentPixelArt } from "./StudentPixelArt";
import "./cloudRewards.css";

const key=()=>crypto.randomUUID();
const attName:Record<CloudAttendanceStatus,string>={present:"Присутствовал",absent:"Отсутствовал",late:"Опоздал",excused:"Уважительная причина"};
const sourceName:Record<string,string>={lesson_attendance:"Награда за урок",achievement:"Достижение",manual_adjustment:"Корректировка",homework:"Домашнее задание",boss:"Контрольная",theory_test:"Тест по теории"};
const studentSourceName:Record<string,string>={lesson_attendance:"За урок",achievement:"Достижение",manual_adjustment:"Изменение награды",homework:"Домашнее задание",boss:"Контрольная",theory_test:"Мини-тест",teacher:"За занятие"};
const tierName:Record<string,string>={low:"Низкий",standard:"Стандартный",high:"Высокий"};
const fmt=(iso:string)=>new Date(iso).toLocaleString("ru-RU",{dateStyle:"short",timeStyle:"short"});
function Head({eyebrow,title,lead,student=false}:{eyebrow:string;title:string;lead:string;student?:boolean}) { return <AdventurePageHead eyebrow={eyebrow} title={title} lead={lead} className="tf-rewards-head" scene={student ? "treasure" : undefined}/>; }
function Balance({b}:{b:CloudRewardBalance}) { return <div className="tf-rewards-balance" aria-label="Игровой баланс"><div><span>Монеты</span><strong>{b.coins}</strong></div><div><span>Опыт</span><strong>{b.xp} XP</strong></div><div><span>Уровень</span><strong>{b.level}</strong></div><div className="tf-rewards-progress"><progress max={Math.max(1,b.xpForNextLevel)} value={b.xpIntoLevel} aria-label="Прогресс до следующего уровня"/><small>До следующего уровня: {b.xpToNextLevel} XP</small></div></div>; }
function Achievements({items,pixel=false}:{items:CloudRewardAchievement[];pixel?:boolean}) { return <div className="tf-rewards-achievements">{items.map(a=><div key={a.id} className={`tf-rewards-achievement${a.unlockedAt?" is-open":""}`}><span className={pixel?"tf-adventure-achievement-glyph":undefined} aria-hidden="true">{pixel?<StudentPixelArt name={a.unlockedAt ? "star" : "lock"}/>:a.iconId}</span><div><strong>{a.title}</strong><p>{a.description}</p><small>{a.unlockedAt?`Получено ${fmt(a.unlockedAt)}`:"Ещё не получено"} · +{a.rewardCoins} монет, +{a.rewardXp} XP</small></div></div>)}</div>; }
function Journal({items,onReverse,canReverse,student=false}:{items:CloudRewardTransaction[];onReverse?:(id:string,reason:string)=>Promise<void>;canReverse?:boolean;student?:boolean}) {
  const [target,setTarget]=useState<string|null>(null); const [reason,setReason]=useState(""); const [busy,setBusy]=useState(false);
  const page = useVisibleItems(items, 10);
  if(!items.length) return <p className="tf-rewards-empty">Наград пока нет. Они появляются за учебные достижения.</p>;
  return <><div className="tf-rewards-journal">{page.visibleItems.map(t=>{const reversed=items.some(x=>x.reversalOfId===t.id); const source=student?(studentSourceName[t.source]??"За учёбу"):(sourceName[t.source]??t.source); return <article key={t.id} className="tf-rewards-tx"><div><strong>{t.rewardKind==="coins"?"Монеты":"Опыт"}: {t.amount>0?"+":""}{t.amount}</strong><p>{source} · {t.reason}</p><small>{fmt(t.createdAt)}{!student&&t.tier?` · ${tierName[t.tier]??t.tier}`:""}{!student&&t.reversalOfId?" · сторно":""}{!student?` · автор ${t.creatorEmail??"система"}`:""}</small></div>{!student&&reversed&&<span className="tf-rewards-tag">Сторнировано</span>}{canReverse&&!t.reversalOfId&&!t.correctionKind&&t.amount>0&&!reversed&&(target===t.id?<div className="tf-rewards-reverse"><label htmlFor={`rev-${t.id}`}>Причина сторно</label><input id={`rev-${t.id}`} value={reason} onChange={e=>setReason(e.target.value)} maxLength={500}/><Button size="sm" variant="ghost" disabled={busy||!reason.trim()} onClick={async()=>{setBusy(true);try{await onReverse?.(t.id,reason.trim());setTarget(null);setReason("");}finally{setBusy(false);}}}>Подтвердить сторно</Button><Button size="sm" variant="ghost" onClick={()=>setTarget(null)}>Отмена</Button></div>:<Button size="sm" variant="ghost" onClick={()=>setTarget(t.id)}>Сторнировать</Button>)}</article>})}</div><ShowMoreButton remaining={page.remaining} pageSize={10} onClick={page.showMore}/></>;
}

function TeacherRewards() {
  const [students,setStudents]=useState<CloudStudent[]>([]); const [studentId,setStudentId]=useState(""); const [data,setData]=useState<Awaited<ReturnType<typeof cloudApi.getStudentRewards>>|null>(null);
  const [occurrences,setOccurrences]=useState<CloudOccurrence[]>([]); const [occId,setOccId]=useState(""); const [att,setAtt]=useState<Awaited<ReturnType<typeof cloudApi.listAttendance>>|null>(null); const [status,setStatus]=useState<CloudAttendanceStatus>("present"); const [tier,setTier]=useState<"low"|"standard"|"high">("standard"); const [kind,setKind]=useState<"coins"|"xp">("coins"); const [amount,setAmount]=useState(""); const [reason,setReason]=useState("");
  const [busy,setBusy]=useState(false); const [error,setError]=useState<string|null>(null); const [notice,setNotice]=useState<string|null>(null);
  useEffect(()=>{void cloudApi.listStudents({}).then(r=>setStudents(r.items)).catch(e=>setError(cloudErrorMessage(e,"Не удалось загрузить учеников")));},[]);
  const load=useCallback(async(sid=studentId)=>{if(!sid)return;setError(null);try{const [d,occ]=await Promise.all([cloudApi.getStudentRewards(sid),cloudApi.listSchedule(new Date(Date.now()-90*86400000).toISOString(),new Date(Date.now()+180*86400000).toISOString(),{studentId:sid})]);setData(d);setOccurrences(occ.occurrences);setOccId(prev=>prev||occ.occurrences[0]?.id||"");}catch(e){setError(cloudErrorMessage(e,"Не удалось загрузить награды"));}},[studentId]);
  useEffect(()=>{if(studentId)void load();},[studentId,load]);
  const loadAtt=useCallback(async(id=occId)=>{if(!id)return;try{setAtt(await cloudApi.listAttendance(id));}catch(e){setError(cloudErrorMessage(e,"Не удалось загрузить посещаемость"));}},[occId]);
  useEffect(()=>{if(occId)void loadAtt();},[occId,loadAtt]);
  const selected=occurrences.find(o=>o.id===occId);
  const run=async(work:()=>Promise<string>)=>{if(busy)return;setBusy(true);setError(null);setNotice(null);try{setNotice(await work());await load();if(occId)await loadAtt();}catch(e){setError(cloudErrorMessage(e,"Операция не выполнена. Повторите"));}finally{setBusy(false);}};
  const saveAtt=(sid:string)=>run(async()=>{await cloudApi.setAttendance(occId,sid,{status},key());return "Посещаемость сохранена на сервере";});
  const award=(sid:string)=>run(async()=>{const r=await cloudApi.awardLesson(occId,sid,tier,key());return r.replayed?"Награда уже была начислена: повтор не изменил баланс":"Награда начислена. Монеты и XP записаны в журнал";});
  const manual=async(e:FormEvent)=>{e.preventDefault();await run(async()=>{await cloudApi.manualReward(studentId,{kind,amount:Number(amount),reason},key());setAmount("");setReason("");return "Корректировка записана отдельной строкой журнала";});};
  const reverse=(txId:string,why:string)=>run(async()=>{await cloudApi.reverseReward(studentId,txId,why,key());return "Сторно записано. Исходная награда сохранена в истории";});
  return <div className="tf-shell-content tf-rewards"><Head eyebrow="Игровой прогресс" title="Награды и достижения" lead="Посещаемость, монеты, опыт и достижения. Это игровые валюты: они не связаны с рублями, оплатами и долгом."/>
    {error&&<Alert tone="danger" title="Операция не выполнена">{error}</Alert>}{notice&&<Alert tone="success" title="Сохранено на сервере">{notice}</Alert>}
    <Card><label className="tf-field__label" htmlFor="rewards-student">Ученик</label><select id="rewards-student" className="tf-input" value={studentId} onChange={e=>{setStudentId(e.target.value);setData(null);setAtt(null);setOccId("");}}><option value="">Выберите ученика</option>{students.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></Card>
    {!studentId&&<p className="tf-rewards-empty">Выберите ученика, чтобы увидеть его игровой баланс и историю.</p>}
    {data&&<><Card><div className="tf-rewards-title"><h2>Баланс ученика</h2><Button size="sm" variant="ghost" onClick={()=>void load()}>Обновить</Button></div><Balance b={data.balance}/><p className="tf-rewards-note">{data.scope.currencies}</p></Card>
      <Card><h2>Посещаемость и награда за урок</h2><label className="tf-field__label" htmlFor="rewards-occ">Занятие</label><select id="rewards-occ" className="tf-input" value={occId} onChange={e=>setOccId(e.target.value)}><option value="">Занятий нет</option>{occurrences.map(o=><option key={o.id} value={o.id}>{new Date(o.startsAt).toLocaleDateString("ru-RU")} · {o.title} · {o.status==="completed"?"завершено":o.status==="scheduled"?"запланировано":"отменено"}</option>)}</select>
        {selected&&<div className="tf-rewards-att"><label htmlFor="rewards-status">Статус посещаемости</label><select id="rewards-status" className="tf-input" value={status} onChange={e=>setStatus(e.target.value as CloudAttendanceStatus)}>{(Object.keys(attName) as CloudAttendanceStatus[]).map(s=><option key={s} value={s}>{attName[s]}</option>)}</select><label htmlFor="rewards-tier">Уровень награды</label><select id="rewards-tier" className="tf-input" value={tier} onChange={e=>setTier(e.target.value as "low"|"standard"|"high")}><option value="low">Низкий</option><option value="standard">Стандартный</option><option value="high">Высокий</option></select>
          {att?.participants.map(p=><div key={p.studentId} className="tf-rewards-person"><strong>{p.studentName}</strong><span>{p.status?attName[p.status]:"Не отмечен"}</span><div><Button size="sm" disabled={busy} onClick={()=>void saveAtt(p.studentId)}>Сохранить посещаемость</Button><Button size="sm" disabled={busy} onClick={()=>void award(p.studentId)}>Начислить награду</Button></div><small>Награда только для завершённого занятия и статуса «Присутствовал». Повтор не удваивает начисление.</small></div>)}
        </div>}
      </Card>
      <Card><h2>Ручная корректировка</h2><form className="tf-rewards-form" onSubmit={manual}><div><label htmlFor="rewards-kind">Валюта</label><select id="rewards-kind" className="tf-input" value={kind} onChange={e=>setKind(e.target.value as "coins"|"xp")}><option value="coins">Монеты</option><option value="xp">Опыт XP</option></select></div><div><label htmlFor="rewards-amount">Целая сумма</label><input id="rewards-amount" className="tf-input" type="number" step="1" required value={amount} onChange={e=>setAmount(e.target.value)}/></div><div className="tf-rewards-wide"><label htmlFor="rewards-reason">Причина</label><input id="rewards-reason" className="tf-input" maxLength={500} required value={reason} onChange={e=>setReason(e.target.value)}/></div><Button type="submit" disabled={busy}>Записать корректировку</Button></form><p className="tf-rewards-note">Отрицательная сумма не может превысить текущий баланс. Записи журнала не удаляются и не переписываются.</p></Card>
      <Card><h2>Журнал начислений</h2><Journal items={data.transactions} canReverse onReverse={reverse}/></Card>
      <Card><h2>Достижения</h2><Achievements items={data.achievements}/><p className="tf-rewards-note">{data.scope.homework} {data.scope.boss}</p></Card></>}
  </div>;
}
function StudentRewardsBody() {
  const [data,setData]=useState<Awaited<ReturnType<typeof cloudApi.getMyRewards>>|null>(null); const [error,setError]=useState<string|null>(null); const [loading,setLoading]=useState(true);
  const load=useCallback(async()=>{setLoading(true);setError(null);try{setData(await cloudApi.getMyRewards());}catch(e){setError(cloudErrorMessage(e,"Не удалось загрузить награды"));}finally{setLoading(false);}} ,[]);
  useEffect(()=>{void load();},[load]);
  if(loading&&!data)return <div className="tf-shell-content tf-rewards"><><Spinner /><p>Загружаем награды…</p></></div>;
  if(error&&!data)return <div className="tf-shell-content tf-rewards"><StateMessage title="Награды недоступны" description={error}/></div>;
  return <div className="tf-shell-content tf-rewards"><Head eyebrow="Мой прогресс" title="Достижения" lead="Твои игровые монеты, опыт и достижения." student/>
    {error&&<Alert tone="danger" title="Не удалось обновить">{error}</Alert>}{data&&<><Card><div className="tf-rewards-title"><h2>Мой баланс</h2><Button size="sm" variant="ghost" onClick={()=>void load()}>Обновить</Button></div><Balance b={data.balance}/></Card><Card><h2>Достижения</h2><Achievements items={data.achievements} pixel/></Card><Card><h2>История наград</h2><Journal items={data.transactions} student/></Card></>}
  </div>;
}
export function CloudRewardsTeacherPage(){return <CloudGate role="teacher"><TeacherRewards/></CloudGate>;}
export function CloudRewardsStudentPage(){return <CloudGate role="student"><StudentRewardsBody/></CloudGate>;}
