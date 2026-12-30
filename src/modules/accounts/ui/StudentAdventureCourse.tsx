import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Alert, Button, Spinner } from "../../../shared/design";
import { ApiError, cloudApi, type CloudStudentCourseView } from "../api/client";
import { StudentLessonAccordion } from "./StudentLessonAccordion";
import { buildAdventureMap, getNodeRequirement, type AdventureMap } from "./studentAdventureModel";
import { StudentAvatarArt, StudentPixelArt } from "./StudentPixelArt";
import { useStudentAppearance } from "./useStudentAppearance";
import "./cloudCourses.css";
import "./studentAdventure.css";

const kindLabel = { lesson: "Дом знаний", practice: "Мастерская", checkpoint: "Башня", boss: "Крепость" };
const statusLabel = { locked: "Закрыто", available: "Можно начать", in_progress: "Продолжить", completed: "Пройдено" };

function drawLandscape(canvas: HTMLCanvasElement, map: AdventureMap) {
  canvas.width = map.width;
  canvas.height = map.height;
  const c = canvas.getContext("2d");
  if (!c) return;
  c.fillStyle = "#35c7df"; c.fillRect(0, 0, map.width, map.height);
  for (let y = 12; y < map.height; y += 18) for (let x = (y % 36) * 7; x < map.width; x += 65) {
    c.fillStyle = (x + y) % 3 ? "#94ecdd" : "#168dca"; c.fillRect(x, y, 15, 2);
    c.fillRect(x + 21, y + 5, 6, 2);
  }
  const islands = new Map<number, typeof map.points>();
  map.points.forEach((point, index) => {
    const section = Math.floor(index / 5);
    islands.set(section, [...(islands.get(section) ?? []), point]);
  });
  if (!map.points.length) islands.set(0, []);
  islands.forEach((points, section) => {
    const cy = 185 + section * 210;
    for (const [cx, rx, ry] of [[225, 200, 118], [520, 165, 108], [815, 200, 118]] as const) {
      for (const [extra, color] of [[18, "#fff5b8"], [12, "#f6bf68"], [6, "#aee767"], [0, "#7bca4a"]] as const) {
        c.fillStyle = color;
        c.beginPath(); c.ellipse(cx, cy + (cx === 520 ? 9 : 0), rx + extra, ry + extra, 0, 0, 2 * Math.PI); c.fill();
      }
    }
    for (let i = 0; i < 57; i++) {
      const x = 90 + ((i * 181 + section * 83) % 870);
      const y = cy - 85 + ((i * 71) % 160);
      c.fillStyle = i % 4 === 0 ? "#ed7ca0" : "#247965";
      c.fillRect(x - 7, y - 12, 14, 14);
      c.fillStyle = i % 4 === 0 ? "#ffb1c2" : "#4baa60";
      c.fillRect(x - 5, y - 16, 10, 9);
      c.fillStyle = "#72563b"; c.fillRect(x - 2, y + 1, 4, 8);
    }
    if (points.length) {
      c.fillStyle = "#ffe1bb";
      for (const x of [430, 690]) {
        c.beginPath(); c.moveTo(x - 45, cy - 54); c.lineTo(x, cy - 115); c.lineTo(x + 45, cy - 54); c.closePath(); c.fill();
        c.fillStyle = "#8e7a9c";
        c.beginPath(); c.moveTo(x - 45, cy - 54); c.lineTo(x, cy - 115); c.lineTo(x + 45, cy - 54); c.closePath(); c.fill();
        c.fillStyle = "#fff7ef";
        c.beginPath(); c.moveTo(x - 15, cy - 94); c.lineTo(x, cy - 115); c.lineTo(x + 15, cy - 94); c.closePath(); c.fill();
      }
    }
  });
  const byId = new Map(map.points.map((point) => [point.node.id, point]));
  c.lineWidth = 14; c.strokeStyle = "#9e583f";
  for (const point of map.points) for (const id of point.node.prerequisiteNodeIds) {
    const source = byId.get(id);
    if (!source) continue;
    c.beginPath(); c.moveTo(source.x, source.y); c.lineTo(point.x, point.y); c.stroke();
  }
  c.lineWidth = 7; c.strokeStyle = "#ffe0a2"; c.setLineDash([10, 7]);
  for (const point of map.points) for (const id of point.node.prerequisiteNodeIds) {
    const source = byId.get(id);
    if (!source) continue;
    c.beginPath(); c.moveTo(source.x, source.y); c.lineTo(point.x, point.y); c.stroke();
  }
  c.setLineDash([]);
}

function AdventureScene({ map, onSelect, selectedId, equipped }: { map: AdventureMap; onSelect: (id: string) => void; selectedId: string | null; equipped: ReturnType<typeof useStudentAppearance> }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  useEffect(() => { if (canvasRef.current) drawLandscape(canvasRef.current, map); }, [map]);
  const clampOffset = useCallback((x: number, y: number, scale: number) => {
    const box = viewportRef.current;
    if (!box) return { x, y };
    const minX = Math.min(0, box.clientWidth - map.width * scale);
    const minY = Math.min(0, box.clientHeight - map.height * scale);
    return { x: Math.max(minX, Math.min(0, x)), y: Math.max(minY, Math.min(0, y)) };
  }, [map.height, map.width]);
  const center = useCallback((scale = zoom) => {
    const focus = map.points.find((point) => point.node.id === map.focusId);
    const box = viewportRef.current;
    if (!box || !focus) return;
    setOffset(clampOffset(box.clientWidth / 2 - focus.x * scale, box.clientHeight * (box.clientWidth <= 600 ? .32 : .5) - focus.y * scale, scale));
  }, [clampOffset, map, zoom]);
  useEffect(() => { center(); }, [map.focusId, map.width, map.height]);
  useEffect(() => { const box = viewportRef.current; if (!box) return; const observer = new ResizeObserver(() => center()); observer.observe(box); return () => observer.disconnect(); }, [center]);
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
    if (drag.current.moved) setOffset(clampOffset(drag.current.left + dx, drag.current.top + dy, zoom));
  };
  const stopDrag = () => { drag.current = null; };
  return <div className="tf-adventure-map" aria-label="Карта курса">
    <div ref={viewportRef} className="tf-adventure-map__viewport" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={stopDrag} onPointerCancel={stopDrag}>
      <div className="tf-adventure-map__world" style={{ width: map.width, height: map.height, transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})` }}>
        <canvas ref={canvasRef} className="tf-adventure-map__canvas" aria-hidden="true" />
        {map.points.map(({ node, x, y, status }) => <button key={node.id} type="button" data-node-id={node.id} className={`tf-adventure-point is-${status} is-${node.kind}`} style={{ left: x, top: y }} onClick={() => onSelect(node.id)} aria-label={`${node.title}. ${statusLabel[status]}. ${kindLabel[node.kind]}`}>
          <span className="tf-adventure-point__building" aria-hidden="true"><span /></span>
          <span className="tf-adventure-point__mark" aria-hidden="true">{status === "completed" ? "✓" : status === "locked" ? "×" : status === "in_progress" ? "↻" : "▶"}</span>
          <span className="tf-adventure-point__title">{node.title}</span>
        </button>)}
        {map.points.find((point) => point.node.id === map.focusId) ? <div className="tf-adventure-hero" style={{ left: map.points.find((point) => point.node.id === map.focusId)!.x, top: map.points.find((point) => point.node.id === map.focusId)!.y }} aria-hidden="true"><StudentAvatarArt equipped={equipped} companion /></div> : null}
      </div>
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
    catch (cause) { if (request === sequence.current) { if (cause instanceof ApiError && cause.status === 401) navigate("/login", { replace: true }); else setError("Не удалось загрузить курс. Проверь соединение и повтори."); } }
    finally { if (request === sequence.current) setLoading(false); }
  }, [navigate]);
  useEffect(() => { void load(); return () => { sequence.current++; }; }, [load]);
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
      {selected && view && <><div className="tf-adventure-dialog__head"><div><p className="tf-adventure-kicker">{kindLabel[selected.kind]}</p><h2 id="adventure-dialog-title">{selected.title}</h2></div><button type="button" onClick={close} aria-label="Закрыть тему">×</button></div><div className="tf-adventure-dialog__body"><p>{selected.description || "Описание появится, когда преподаватель его добавит."}</p><p><strong>{statusLabel[selected.status ?? "locked"]}</strong></p>{selected.status === "locked" ? <p>{getNodeRequirement(selected, view.nodes, view.level)}</p> : selected.kind === "boss" ? <p><Link to={`/app/student/shop?view=boss#boss-${encodeURIComponent(selected.id)}`}>Результаты контрольной</Link></p> : <>{selected.status === "available" && <Button disabled={busy !== null} onClick={() => void start(selected.id)}>{busy ? "Открываем…" : "Начать тему"}</Button>}<StudentLessonAccordion key={selected.id} nodes={[selected]} allNodes={view.nodes} onStart={(id) => void start(id)} busy={busy} onCourseRefresh={() => load(true)} /></>}{selected.kind !== "boss" && <Link to="/app/student/homework">Мои задания</Link>}</div><div className="tf-adventure-dialog__foot"><button type="button" onClick={close}>Вернуться на карту</button></div></>}
    </dialog>
  </section>;
}
