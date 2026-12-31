import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Alert, Button, Card, StateMessage } from "../../../shared/design";
import { ApiError, cloudApi, cloudErrorMessage, type CloudHomeworkAssignment, type CloudHomeworkDetail, type CloudHomeworkStatus, type CloudHomeworkSubmission, type CloudStudent } from "../api/client";
import { CloudGate } from "./CloudWorkspace";
import { ShowMoreButton, useVisibleItems } from "./ShowMore";
import { AdventurePageHead } from "./AdventurePageHead";
import "./cloudHomework.css";
const key = () => crypto.randomUUID();
const statusName: Record<CloudHomeworkStatus, string> = { assigned: "Назначено", submitted: "Сдано на проверку", reviewed: "Проверено", returned: "Возвращено на доработку" };
const tierName: Record<string, string> = { low: "Низкий", standard: "Стандартный", high: "Высокий" };
const fmt = (v: string) => new Date(v).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" });
const bytes = (n: number) => n < 1024 ? `${n} Б` : n < 1048576 ? `${(n / 1024).toFixed(1)} КБ` : `${(n / 1048576).toFixed(2)} МБ`;
function Head({ eyebrow, title, lead, student = false }: { eyebrow: string; title: string; lead: string; student?: boolean }) { return <AdventurePageHead eyebrow={eyebrow} title={title} lead={lead} className="tf-homework-head" scene={student ? "quest" : undefined}/>; }
function Status({ s }: { s: CloudHomeworkStatus }) { return <span className={`tf-hw-status is-${s}`}>{statusName[s]}</span>; }
function Revision({ item, student = false }: { item: CloudHomeworkSubmission; student?: boolean }) {
  return <article className="tf-hw-revision" data-revision={item.revision}>
    <div className="tf-hw-revision-head"><h3>{student ? "Версия ответа" : "Ревизия"} {item.revision}</h3><span className="tf-hw-muted">Отправлена {fmt(item.submittedAt)}</span></div>
    {item.submissionText && <p className="tf-hw-answer">{item.submissionText}</p>}
    {item.submissionUrl && <p><a className="tf-hw-link" href={item.submissionUrl} target="_blank" rel="noopener noreferrer">Ссылка на работу ↗</a></p>}
    {item.attachments.length > 0 && <ul className="tf-hw-files">{item.attachments.map(a => <li key={a.id}><a href={a.downloadUrl} download={a.name} className="tf-hw-download">{a.name}</a><small>{bytes(a.sizeBytes)}{student ? "" : ` · ${a.mimeType}`}</small></li>)}</ul>}
    {item.teacherComment && <div className="tf-hw-comment"><strong>Комментарий преподавателя{item.reviewedAt ? ` · ${fmt(item.reviewedAt)}` : ""}</strong><p>{item.teacherComment}</p>{item.reviewedAt && <small>Награда: {item.coinsAwarded} монет и {item.xpAwarded} XP · уровень {tierName[item.rewardTier ?? ""] ?? item.rewardTier}</small>}</div>}
  </article>;
}
function Detail({ detail, children, student = false }: { detail: CloudHomeworkDetail; children?: React.ReactNode; student?: boolean }) {
  const a = detail.assignment;
  const submissions = useVisibleItems(detail.submissions, 10);
  return <div className="tf-hw-detail"><Card><div className="tf-hw-detail-head"><div><p className="tf-page-eyebrow">Домашнее задание</p><h2>{a.title}</h2></div><Status s={a.status}/></div>
    {a.description && <p className="tf-hw-description">{a.description}</p>}
    <p className="tf-hw-meta">{a.dueAt ? `Срок: ${fmt(a.dueAt)}` : "Без срока"} · {student ? "Версия" : "Ревизия"} {a.revision}{a.lessonTitle ? ` · Занятие: ${a.lessonTitle}` : ""}{a.courseNodeTitle ? ` · Тема: ${a.courseNodeTitle}` : ""}</p>
    {children}
    {detail.submissions.length === 0 ? <p className="tf-hw-muted">{student ? "Вы ещё не отправляли решение." : "Ученик ещё не отправлял решение."}</p> : <>{submissions.visibleItems.map(s => <Revision key={s.id} item={s} student={student}/>)}<ShowMoreButton remaining={submissions.remaining} pageSize={10} onClick={submissions.showMore}/></>}
  </Card></div>;
}
function TeacherBody() {
  const [students, setStudents] = useState<CloudStudent[]>([]);
  const [items, setItems] = useState<CloudHomeworkAssignment[]>([]); const [filter, setFilter] = useState("");
  const [detail, setDetail] = useState<CloudHomeworkDetail | null>(null);
  const [studentId, setStudentId] = useState(""); const [title, setTitle] = useState(""); const [description, setDescription] = useState(""); const [dueAt, setDueAt] = useState("");
  const [comment, setComment] = useState(""); const [tier, setTier] = useState<"low" | "standard" | "high">("standard");
  const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(true); const [error, setError] = useState<string | null>(null); const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(async (sid = filter) => { setLoading(true); setError(null); try { const r = await cloudApi.listHomework(sid || undefined); setItems(r.assignments); } catch (e) { setError(cloudErrorMessage(e, "Не удалось загрузить домашние задания")); } finally { setLoading(false); } }, [filter]);
  useEffect(() => { void cloudApi.listStudents({}).then(r => setStudents(r.items)).catch(e => setError(cloudErrorMessage(e, "Не удалось загрузить учеников"))); }, []);
  useEffect(() => { void load(); }, [load]);
  const open = async (id: string) => { setError(null); setNotice(null); try { const d = await cloudApi.getHomework(id); setDetail(d); setComment(d.assignment.reviewedAt ? d.assignment.teacherComment : ""); setTier((d.assignment.rewardTier as "low" | "standard" | "high") || "standard"); } catch (e) { setError(cloudErrorMessage(e, "Не удалось открыть задание")); } };
  const run = async (work: () => Promise<void>) => { if (busy) return; setBusy(true); setError(null); setNotice(null); try { await work(); } catch (e) { setError(cloudErrorMessage(e, "Операция не выполнена. Проверьте соединение и повторите")); } finally { setBusy(false); } };
  const create = (e: FormEvent) => { e.preventDefault(); void run(async () => { const d = await cloudApi.createHomework({ studentId, title, description, dueAt: dueAt ? new Date(dueAt).toISOString() : null }, key()); setDetail(d); setTitle(""); setDescription(""); setDueAt(""); setNotice("Задание сохранено на сервере"); await load(); }); };
  const review = () => { if (!detail) return; void run(async () => { const r = await cloudApi.reviewHomework(detail.assignment.id, { tier, comment, expectedRevision: detail.assignment.revision }, key()); setDetail(r); setNotice(r.rewardExisting ? "Комментарий проверки обновлён. Награда за эту ревизию повторно не начислялась" : "Работа проверена. Награда записана в журнал один раз за ревизию"); await load(); }); };
  const giveBack = () => { if (!detail) return; void run(async () => { const r = await cloudApi.returnHomework(detail.assignment.id, { comment, expectedRevision: detail.assignment.revision }, key()); setDetail(r); setNotice("Работа возвращена ученику на доработку"); await load(); }); };
  const visibleItems = useVisibleItems(items, 10);
  return <div className="tf-shell-content tf-homework"><Head eyebrow="Учебная работа" title="Домашние задания" lead="Назначайте работу, проверяйте ревизии и возвращайте на доработку. Награда начисляется один раз за проверенную ревизию."/>
    {error && <Alert tone="danger" title="Операция не выполнена">{error}</Alert>}{notice && <Alert tone="success" title="Сохранено на сервере">{notice}</Alert>}
    <Card><h2>Новое задание</h2><form className="tf-hw-create" onSubmit={create}>
      <div><label htmlFor="hw-student">Ученик</label><select id="hw-student" className="tf-input" required value={studentId} onChange={e => setStudentId(e.target.value)}><option value="">Выберите ученика</option>{students.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
      <div><label htmlFor="hw-title">Название</label><input id="hw-title" className="tf-input" required maxLength={300} value={title} onChange={e => setTitle(e.target.value)}/></div>
      <div><label htmlFor="hw-due">Срок (необязательно)</label><input id="hw-due" className="tf-input" type="datetime-local" value={dueAt} onChange={e => setDueAt(e.target.value)}/></div>
      <div className="tf-hw-wide"><label htmlFor="hw-desc">Описание</label><textarea id="hw-desc" className="tf-input" rows={3} maxLength={5000} value={description} onChange={e => setDescription(e.target.value)}/></div>
      <div className="tf-hw-wide"><Button type="submit" disabled={busy || !studentId || !title.trim()}>Назначить задание</Button></div>
    </form></Card>
    <Card><div className="tf-hw-list-head"><h2>Выданные задания <span className="tf-hw-count">{items.length}</span></h2><div><label htmlFor="hw-filter">Ученик</label><select id="hw-filter" className="tf-input" value={filter} onChange={e => setFilter(e.target.value)}><option value="">Все ученики</option>{students.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div></div>
      {loading && !items.length ? <p className="tf-hw-muted">Загружаем задания…</p> : items.length === 0 ? <p className="tf-hw-muted">Заданий пока нет. Создайте первое задание выше.</p> : <><div className="tf-hw-list">{visibleItems.visibleItems.map(a => <button type="button" key={a.id} className={`tf-hw-list-item${detail?.assignment.id === a.id ? " is-active" : ""}`} aria-pressed={detail?.assignment.id === a.id} onClick={() => void open(a.id)}><span><strong>{a.title}</strong><small>{a.studentName} · ревизия {a.revision}{a.dueAt ? ` · срок ${fmt(a.dueAt)}` : ""}</small></span><Status s={a.status}/></button>)}</div><ShowMoreButton remaining={visibleItems.remaining} pageSize={10} onClick={visibleItems.showMore}/></>}
    </Card>
    {detail && <Detail detail={detail}>
      {detail.assignment.status === "submitted" && <div className="tf-hw-review"><h3>Проверка ревизии {detail.assignment.revision}</h3><div><label htmlFor="hw-tier">Уровень награды</label><select id="hw-tier" className="tf-input" value={tier} onChange={e => setTier(e.target.value as "low" | "standard" | "high")}><option value="low">Низкий</option><option value="standard">Стандартный</option><option value="high">Высокий</option></select></div><div className="tf-hw-wide"><label htmlFor="hw-comment">Комментарий ученику</label><textarea id="hw-comment" className="tf-input" rows={3} maxLength={5000} value={comment} onChange={e => setComment(e.target.value)}/></div><div className="tf-hw-wide tf-hw-actions"><Button type="button" disabled={busy} onClick={review}>Проверить и начислить награду</Button><Button type="button" variant="ghost" disabled={busy} onClick={giveBack}>Вернуть на доработку</Button></div><p className="tf-hw-muted">Награда берётся из курса ученика. Повторная проверка той же ревизии меняет только комментарий.</p></div>}
      {detail.assignment.status === "reviewed" && <div className="tf-hw-review"><h3>Комментарий проверки</h3><div className="tf-hw-wide"><label htmlFor="hw-comment">Комментарий ученику</label><textarea id="hw-comment" className="tf-input" rows={2} maxLength={5000} value={comment} onChange={e => setComment(e.target.value)}/></div><div className="tf-hw-actions"><Button type="button" disabled={busy} onClick={review}>Обновить комментарий</Button></div><p className="tf-hw-muted">Ревизия уже проверена: повторное сохранение не начисляет монеты и XP ещё раз.</p></div>}
    </Detail>}
  </div>;
}
function StudentBody() {
  const [items, setItems] = useState<CloudHomeworkAssignment[]>([]); const [detail, setDetail] = useState<CloudHomeworkDetail | null>(null); const [loading, setLoading] = useState(true);
  const [text, setText] = useState(""); const [url, setUrl] = useState(""); const [files, setFiles] = useState<File[]>([]); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const [notice, setNotice] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const dirty = Boolean(text.trim() || url.trim() || files.length);
  useEffect(() => { if (!dirty) return; const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); }; window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn); }, [dirty]);
  const loadList = useCallback(async () => { setLoading(true); try { const r = await cloudApi.myHomework(); setItems(r.assignments); } catch (e) { setError(cloudErrorMessage(e, "Не удалось загрузить задания")); } finally { setLoading(false); } }, []);
  useEffect(() => { void loadList(); }, [loadList]);
  const open = async (id: string) => { if (detail && dirty && !window.confirm("Ответ ещё не отправлен. Открыть задание заново?")) return; setError(null); setNotice(null); try { setDetail(await cloudApi.myHomeworkDetail(id)); setText(""); setUrl(""); setFiles([]); setConflict(false); } catch (e) { setError(cloudErrorMessage(e, "Не удалось открыть задание")); } };
  const visibleItems = useVisibleItems(items, 10);
  const toBase64 = (file: File) => new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onerror = () => reject(new Error("Не удалось прочитать файл")); reader.onload = () => resolve(String(reader.result).split(",")[1] ?? ""); reader.readAsDataURL(file); });
  const submit = (e: FormEvent) => { e.preventDefault(); if (!detail || conflict) return; const current = detail.assignment; if (busy) return; setBusy(true); setError(null); setNotice(null); void (async () => {
    try {
      if (files.length > 3) throw new Error("Можно прикрепить не больше 3 файлов");
      if (files.some(f => f.size > 5 * 1024 * 1024)) throw new Error("Каждый файл должен быть не больше 5 МБ");
      if (!text.trim() && !url.trim() && files.length === 0) throw new Error("Добавьте текст ответа или ссылку либо прикрепите файл");
      if (url.trim() && !/^https?:\/\/[^\s]+$/i.test(url.trim())) throw new Error("Ссылка должна начинаться с http:// или https://");
      if (files.some(f => !/\.(png|jpe?g|webp|gif|pdf|txt|csv|docx|xlsx)$/i.test(f.name))) throw new Error("Этот формат файла не поддерживается");
      const attachments = await Promise.all(files.map(async f => ({ name: f.name, mimeType: f.type || "application/octet-stream", dataBase64: await toBase64(f), size: f.size })));
      const r = await cloudApi.submitHomework(current.id, { submissionText: text, submissionUrl: url, expectedRevision: current.revision, attachments: attachments.map(({ size: _size, ...a }) => a) }, key());
      setDetail(r); setText(""); setUrl(""); setFiles([]); setNotice(`Версия ${r.assignment.revision} отправлена на проверку`); await loadList();
    } catch (err) { if (err instanceof ApiError && err.status === 409) { try { setDetail(await cloudApi.myHomeworkDetail(current.id)); setConflict(true); setError("Задание изменилось. Проверь новые условия и реши, отправлять ли подготовленный ответ. Текст и файлы сохранены в этом окне."); } catch { setError("Задание изменилось, но не удалось загрузить новую версию. Повтори попытку позже."); } } else setError(err instanceof Error && !(err instanceof ApiError) ? err.message : cloudErrorMessage(err, "Не удалось отправить ответ. Обновите задание и проверьте результат.")); } finally { setBusy(false); }
  })(); };
  return <div className="tf-shell-content tf-homework"><Head eyebrow="Моя учёба" title="Домашние задания" lead="Читай задание преподавателя, прикрепляй решение и следи за проверкой. Каждая отправка сохраняет новую версию ответа." student/>
    {error && <Alert tone="danger" title="Действие не выполнено">{error}</Alert>}{notice && <Alert tone="success" title="Ответ отправлен">{notice}</Alert>}
    <Card><h2>Мои задания <span className="tf-hw-count">{items.length}</span></h2>{loading && !items.length ? <p className="tf-hw-muted">Загружаем задания…</p> : items.length === 0 ? <StateMessage title="Заданий пока нет" description="Когда преподаватель назначит работу, она появится здесь."/> : <><div className="tf-hw-list">{visibleItems.visibleItems.map(a => <button type="button" key={a.id} className={`tf-hw-list-item${detail?.assignment.id === a.id ? " is-active" : ""}`} aria-pressed={detail?.assignment.id === a.id} onClick={() => void open(a.id)}><span><strong>{a.title}</strong><small>Версия {a.revision}{a.dueAt ? ` · срок ${fmt(a.dueAt)}` : ""}</small></span><Status s={a.status}/></button>)}</div><ShowMoreButton remaining={visibleItems.remaining} pageSize={10} onClick={visibleItems.showMore}/></>}</Card>
    {detail && <Detail detail={detail} student>
      {(detail.assignment.status === "assigned" || detail.assignment.status === "returned" || detail.assignment.status === "submitted") && <form className="tf-hw-submit" onSubmit={submit}><h3>{detail.assignment.status === "assigned" ? "Отправить решение" : "Отправить новую версию"}</h3>
        <div><label htmlFor="hw-text">Текст ответа</label><textarea id="hw-text" className="tf-input" rows={4} maxLength={20000} value={text} onChange={e => setText(e.target.value)}/></div>
        <div><label htmlFor="hw-url">Ссылка на работу (http или https)</label><input id="hw-url" className="tf-input" type="url" maxLength={2000} value={url} onChange={e => setUrl(e.target.value)} placeholder="https://…"/></div>
        <div><label htmlFor="hw-files">Файлы: до 3, каждый до 5 МБ</label><input id="hw-files" className="tf-input" type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,text/plain,text/csv,.docx,.xlsx" onChange={e => setFiles(Array.from(e.target.files ?? []))}/><small className="tf-hw-muted">PNG, JPEG, WebP, GIF, PDF, TXT, CSV, DOCX или XLSX.</small></div>
        {files.length > 0 && <ul className="tf-hw-files">{files.map((f, i) => <li key={`${f.name}-${i}`}><span>{f.name}</span><small>{bytes(f.size)}</small></li>)}</ul>}
        {conflict && <Button type="button" variant="secondary" onClick={() => { setConflict(false); setError(null); }}>Проверил изменения, отправить ответ</Button>}
        <Button type="submit" disabled={busy || conflict}>{busy ? "Отправляем…" : "Отправить ответ"}</Button>
        <p className="tf-hw-muted">После отправки дождитесь сообщения о сохранении ответа.</p>
      </form>}
      {detail.assignment.status === "reviewed" && <p className="tf-hw-muted">Работа проверена. Если преподаватель вернёт её на доработку, появится возможность отправить новую версию.</p>}
    </Detail>}
  </div>;
}
export function CloudHomeworkTeacherPage() { return <CloudGate role="teacher"><TeacherBody/></CloudGate>; }
export function CloudHomeworkStudentPage() { return <CloudGate role="student"><StudentBody/></CloudGate>; }
