import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Alert, Button, Spinner } from "../../../shared/design";
import { ApiError, cloudApi, type CloudCourseNode, type CloudStudentCourseView } from "../api/client";
import { StudentLessonAccordion } from "./StudentLessonAccordion";
import { buildAdventureMap, getNodeRequirement } from "./studentAdventureModel";
import { drawAdventureLandscape, type AdventureLandscapeOverlay } from "./studentAdventureLandscape";
import { StudentAvatarArt, StudentPixelArt } from "./StudentPixelArt";
import { useStudentAppearance } from "./useStudentAppearance";
import "./cloudCourses.css";
import "./studentAdventure.css";

const kindLabel = { lesson: "Дом знаний", practice: "Мастерская", checkpoint: "Башня", boss: "Крепость" };
const statusLabel = { locked: "Закрыто", available: "Можно начать", in_progress: "Продолжить", completed: "Пройдено" };

function AdventureNodeBanner({ node, equipped }: { node: CloudCourseNode; equipped: ReturnType<typeof useStudentAppearance> }) {
  const status = node.status ?? "locked";
  return <div className={`tf-node-banner is-${node.kind} is-${status}`}>
    <div className="tf-node-banner__sky" aria-hidden="true"><i /><i /><i /></div>
    <div className="tf-node-banner__land" aria-hidden="true"><span className="tf-node-banner__hill" /><span className="tf-node-banner__hill" /><span className="tf-node-banner__hill" /></div>
    <div className="tf-node-banner__figure"><StudentAvatarArt equipped={equipped} companion /><span className="tf-node-banner__object"><StudentPixelArt name={status === "locked" ? "lock" : node.kind === "boss" ? "dragon" : "chest"} /></span></div>
    <div className="tf-node-banner__caption"><span>Глава маршрута · точка {node.position}</span><strong>{kindLabel[node.kind]}</strong></div>
  </div>;
}

function AdventureScene({ map, onSelect, selectedId, equipped }: { map: ReturnType<typeof buildAdventureMap>; onSelect: (id: string) => void; selectedId: string | null; equipped: ReturnType<typeof useStudentAppearance> }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const walkTimer = useRef<number | null>(null);
  const [zoom, setZoom] = useState(1);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [overlay, setOverlay] = useState<AdventureLandscapeOverlay>({ sparkles: [], boats: [] });
  const focus = map.points.find((point) => point.node.id === map.focusId) ?? null;
  const lastFocus = useRef<string | null>(map.focusId);
  const [hero, setHero] = useState<{ x: number; y: number } | null>(focus ? { x: focus.x, y: focus.y } : null);
  const [walking, setWalking] = useState(false);
  const fitScale = viewportWidth > map.width ? viewportWidth / map.width : 1;
  const renderScale = zoom * fitScale;
  useEffect(() => { if (canvasRef.current) setOverlay(drawAdventureLandscape(canvasRef.current, map)); }, [map]);
  useEffect(() => {
    const previous = lastFocus.current;
    lastFocus.current = map.focusId;
    if (!focus) { setHero(null); setWalking(false); return; }
    const from = previous && previous !== focus.node.id ? map.points.find((point) => point.node.id === previous) : undefined;
    if (from && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      // Сначала возвращаем героя на прежний остров, затем следующим кадром запускаем CSS-переход к новому.
      setHero({ x: from.x, y: from.y });
      setWalking(true);
      const frame = requestAnimationFrame(() => setHero({ x: focus.x, y: focus.y }));
      if (walkTimer.current) window.clearTimeout(walkTimer.current);
      walkTimer.current = window.setTimeout(() => { setWalking(false); walkTimer.current = null; }, 1250);
      return () => cancelAnimationFrame(frame);
    }
    setWalking(false);
    setHero({ x: focus.x, y: focus.y });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map.focusId]);
  useEffect(() => () => { if (walkTimer.current) window.clearTimeout(walkTimer.current); }, []);
  const clampOffset = useCallback((x: number, y: number, scale: number) => {
    const box = viewportRef.current;
    if (!box) return { x, y };
    const minX = Math.min(0, box.clientWidth - map.width * scale);
    const minY = Math.min(0, box.clientHeight - map.height * scale);
    return { x: Math.max(minX, Math.min(0, x)), y: Math.max(minY, Math.min(0, y)) };
  }, [map.height, map.width]);
  const center = useCallback((nextZoom = zoom) => {
    const target = map.points.find((point) => point.node.id === map.focusId);
    const box = viewportRef.current;
    if (!box || !target) return;
    const scale = nextZoom * Math.max(1, box.clientWidth / map.width);
    setOffset(clampOffset(box.clientWidth / 2 - target.x * scale, box.clientHeight * (box.clientWidth <= 600 ? .32 : .5) - target.y * scale, scale));
  }, [clampOffset, map, zoom]);
  useEffect(() => { center(); }, [center, map.focusId, map.width, map.height, viewportWidth]);
  useEffect(() => {
    const box = viewportRef.current;
    if (!box) return;
    const observer = new ResizeObserver(() => setViewportWidth(box.clientWidth));
    setViewportWidth(box.clientWidth);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  const changeZoom = (next: number) => { setZoom(next); center(next); };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button, a")) return;
    drag.current = { x: event.clientX, y: event.clientY, left: offset.x, top: offset.y, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current || selectedId) return;
    const dx = event.clientX - drag.current.x, dy = event.clientY - drag.current.y;
    if (Math.abs(dx) + Math.abs(dy) > 5) drag.current.moved = true;
    if (drag.current.moved) setOffset(clampOffset(drag.current.left + dx, drag.current.top + dy, renderScale));
  };
  const stopDrag = () => { drag.current = null; };
  return <div className="tf-adventure-map" aria-label="Карта курса. Перемещай карту и открывай точки маршрута">
    <div ref={viewportRef} className="tf-adventure-map__viewport" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={stopDrag} onPointerCancel={stopDrag}>
      <div className="tf-adventure-map__world" style={{ width: map.width, height: map.height, transform: `translate(${offset.x}px, ${offset.y}px) scale(${renderScale})` }}>
        <canvas ref={canvasRef} className="tf-adventure-map__canvas" aria-hidden="true" />
        <div className="tf-adventure-map__decor" aria-hidden="true">
          {overlay.sparkles.map((sparkle, index) => <i key={`sparkle-${index}`} className="tf-adventure-sparkle" style={{ left: sparkle.x, top: sparkle.y, width: sparkle.size, height: sparkle.size, animationDelay: `${sparkle.delay}s` }} />)}
          {overlay.boats.map((boat, index) => <span key={`boat-${index}`} className={`tf-adventure-boat${boat.flip ? " is-flipped" : ""}`} style={{ left: boat.x, top: boat.y }}><span className="tf-adventure-boat__sprite" style={{ animationDelay: `${boat.delay}s` }}><StudentPixelArt name="boat" /></span></span>)}
        </div>
        {map.points.map(({ node, x, y, status }) => <button key={node.id} type="button" data-node-id={node.id} className={`tf-adventure-point is-${status} is-${node.kind}`} style={{ left: x, top: y }} onClick={() => onSelect(node.id)} aria-label={`Шаг ${node.position}. ${node.title}. ${statusLabel[status]}. ${kindLabel[node.kind]}`} title={node.title}>
          <span className="tf-adventure-point__building" aria-hidden="true"><span /></span>
          <span className="tf-adventure-point__mark" aria-hidden="true">{status === "completed" ? "✓" : status === "locked" ? <StudentPixelArt name="lock" className="tf-adventure-point__lock" /> : "▶"}</span>
          <span className="tf-adventure-point__title"><small>Шаг {node.position}</small><strong>{node.title}</strong></span>
        </button>)}
        {hero ? <div className={`tf-adventure-hero${walking ? " is-walking" : ""}`} style={{ left: hero.x, top: hero.y }} aria-hidden="true"><StudentAvatarArt equipped={equipped} companion /></div> : null}
      </div>
    </div>
    <div className="tf-adventure-map__legend" aria-label="Обозначения карты">
      <span><i className="is-current" />Текущий шаг</span>
      <span><i className="is-open" />Можно открыть</span>
      <span><i className="is-done" />Пройдено</span>
    </div>
    <div className="tf-adventure-map__controls" aria-label="Управление картой">
      <button type="button" onClick={() => changeZoom(Math.max(.65, +(zoom - .2).toFixed(2)))} disabled={zoom <= .65} aria-label="Уменьшить карту">−</button>
      <button type="button" onClick={() => center()} disabled={!map.focusId}>К герою</button>
      <button type="button" onClick={() => changeZoom(Math.min(1.6, +(zoom + .2).toFixed(2)))} disabled={zoom >= 1.6} aria-label="Увеличить карту">+</button>
    </div>
  </div>;
}

export function StudentAdventureCourse() {
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState<CloudStudentCourseView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [skillFilter, setSkillFilter] = useState<"all" | "active" | "completed">("all");
  const equipped = useStudentAppearance();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const sequence = useRef(0);
  const navigate = useNavigate();
  const mode = params.get("view") ?? "map";
  const selectedId = params.get("node");
  const initialNodeId = useRef(selectedId);
  const map = useMemo(() => view ? buildAdventureMap(view, initialNodeId.current) : null, [view]);
  const selected = view?.nodes.find((node) => node.id === selectedId) ?? null;
  const load = useCallback(async (silent = false) => {
    const request = ++sequence.current;
    if (!silent) setLoading(true);
    setError(null);
    try { const result = await cloudApi.myCourses(); if (request === sequence.current) setView(result.current); }
    catch (cause) { if (request === sequence.current) { if (cause instanceof ApiError && cause.status === 401) navigate("/login", { replace: true }); else if (!silent) setError("Не удалось загрузить курс. Проверь соединение и повтори."); } }
    finally { if (request === sequence.current) setLoading(false); }
  }, [navigate]);
  useEffect(() => { void load(); return () => { sequence.current++; }; }, [load]);
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") void load(true); };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [load]);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (selected && dialog && !dialog.open) dialog.showModal();
    if (!selected && dialog?.open) dialog.close();
  }, [selected]);
  const choose = (id: string) => { triggerRef.current = document.activeElement as HTMLElement; setParams((previous) => { const next = new URLSearchParams(previous); next.set("node", id); return next; }); };
  const close = () => { setParams((previous) => { const next = new URLSearchParams(previous); next.delete("node"); return next; }); requestAnimationFrame(() => (triggerRef.current ?? document.getElementById("cloud-main"))?.focus()); };
  const start = async (id: string) => {
    if (!view || busy) return;
    setBusy(id); setError(null);
    try { await cloudApi.startCourseNode(view.course.id, id); await load(true); }
    catch { await load(true); setError("Не получилось начать урок. Обнови курс и попробуй снова."); }
    finally { setBusy(null); }
  };
  const setMode = (nextMode: string) => setParams((previous) => { const next = new URLSearchParams(previous); next.set("view", nextMode); next.delete("node"); return next; });
  const current = map?.points.find((point) => point.node.id === map.focusId);
  return <section className="tf-adventure-course" aria-label="Учебный маршрут">
    <div className="tf-adventure-course__head"><div><p className="tf-adventure-kicker">Твой учебный мир</p><h1>{mode === "skills" ? "Навыки" : mode === "list" ? "Список тем" : "Карта мира"}</h1>{view && <p>{view.course.title}</p>}</div><Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}>Обновить</Button></div>
    {error && <Alert tone="danger" title="Курс недоступен">{error} <button type="button" onClick={() => void load()}>Повторить</button></Alert>}
    {loading && !view ? <div className="tf-adventure-map tf-adventure-map--loading" role="status"><Spinner /><span>Загружаем твой мир…</span></div> : !view ? <div className="tf-adventure-empty"><StudentPixelArt name="chest" /><h2>Преподаватель пока не назначил курс</h2><p>Загляни в расписание или задания.</p><Link to="/app/student?view=schedule">Расписание</Link></div> : <>
      <div className="tf-adventure-tabs" role="group" aria-label="Вид маршрута"><button type="button" aria-pressed={mode === "map"} onClick={() => setMode("map")}>Карта</button><button type="button" aria-pressed={mode === "skills"} onClick={() => setMode("skills")}>Навыки</button><button type="button" aria-pressed={mode === "list"} onClick={() => setMode("list")}>Список</button></div>
      {mode === "map" && map ? <AdventureScene map={map} selectedId={selectedId} onSelect={choose} equipped={equipped} /> : mode === "skills" ? <div className="tf-adventure-skills"><p>Освоено {view.completedCount} из {view.total}</p><progress max={Math.max(1, view.total)} value={view.completedCount} aria-label="Освоенные темы" /><div className="tf-adventure-tabs" role="group" aria-label="Фильтр навыков"><button type="button" aria-pressed={skillFilter === "all"} onClick={() => setSkillFilter("all")}>Все</button><button type="button" aria-pressed={skillFilter === "active"} onClick={() => setSkillFilter("active")}>Изучаю</button><button type="button" aria-pressed={skillFilter === "completed"} onClick={() => setSkillFilter("completed")}>Освоено</button></div><div className="tf-adventure-skill-grid">{view.nodes.filter((node) => skillFilter === "all" || (skillFilter === "completed" ? node.status === "completed" : node.status === "available" || node.status === "in_progress")).map((node) => <button key={node.id} type="button" onClick={() => choose(node.id)}><strong>{node.title}</strong><span>{statusLabel[node.status ?? "locked"]}</span>{node.status === "locked" && <small>{getNodeRequirement(node, view.nodes, view.level)}</small>}</button>)}</div></div> : <div className="tf-adventure-list"><StudentLessonAccordion nodes={view.nodes} onStart={(id) => void start(id)} busy={busy} onCourseRefresh={() => load(true)} /></div>}
      {!view.nodes.length && <p className="tf-adventure-empty">В курсе пока нет тем.</p>}
      <div className="tf-adventure-summary"><div><span>Твой путь</span><strong>{view.completedCount} из {view.total} тем пройдено</strong><progress max={Math.max(1, view.total)} value={view.completedCount} aria-label="Прогресс курса" /></div><div><span>Следующий шаг</span><strong>{current?.node.title ?? "Все темы пройдены"}</strong>{current && <button type="button" onClick={() => choose(current.node.id)}>{current.status === "locked" ? "Узнать условие" : current.status === "completed" ? "Повторить" : "Открыть тему"}</button>}</div></div>
    </>}
    <dialog ref={dialogRef} className="tf-adventure-dialog" aria-labelledby="adventure-dialog-title" onCancel={(event) => { event.preventDefault(); close(); }}>
      {selected && view && <>
        <div className="tf-adventure-dialog__head"><div><p className="tf-adventure-kicker">{view.course.title} · точка {selected.position}</p><h2 id="adventure-dialog-title">{selected.title}</h2></div><button type="button" onClick={close} aria-label="Закрыть тему">×</button></div>
        <div className="tf-adventure-dialog__body">
          <AdventureNodeBanner node={selected} equipped={equipped} />
          <div className="tf-node-brief"><div><span className={`tf-node-brief__status is-${selected.status ?? "locked"}`}>{statusLabel[selected.status ?? "locked"]}</span><h3>{selected.status === "locked" ? "Путь пока закрыт" : selected.status === "completed" ? "Этап пройден" : selected.status === "in_progress" ? "Приключение продолжается" : "Новая территория ждёт"}</h3><p>{selected.description || "Преподаватель пока не добавил описание этой темы."}</p></div>{selected.status === "available" && <Button disabled={busy !== null} onClick={() => void start(selected.id)}>{busy ? "Открываем…" : "Начать тему →"}</Button>}</div>
          {selected.status === "locked" ? <><div className="tf-node-guidance"><StudentPixelArt name="lock" /><div><strong>Как открыть путь</strong><p>{getNodeRequirement(selected, view.nodes, view.level)}</p></div></div>{selected.theory && (selected.theory.isPublished || selected.theory.attemptsCount > 0) && <StudentLessonAccordion key={selected.id} nodes={[selected]} allNodes={view.nodes} onStart={(id) => void start(id)} busy={busy} onCourseRefresh={() => load(true)} />}</> : selected.kind === "boss" ? <Link className="tf-node-quest-link" to={`/app/student/shop?view=boss#boss-${encodeURIComponent(selected.id)}`}>К испытанию стража →</Link> : <StudentLessonAccordion key={selected.id} nodes={[selected]} allNodes={view.nodes} onStart={(id) => void start(id)} busy={busy} onCourseRefresh={() => load(true)} />}
          {selected.kind !== "boss" && <Link className="tf-node-quest-link" to="/app/student/homework">Мои задания →</Link>}
        </div>
        <div className="tf-adventure-dialog__foot"><button type="button" onClick={close}>← Вернуться на карту</button><span>Завершение этапа подтверждает преподаватель</span></div>
      </>}
    </dialog>
  </section>;
}
