import type { AdventureMap, AdventurePoint } from "./studentAdventureModel";

export type AdventureSparkle = { x: number; y: number; delay: number; size: number };
export type AdventureBoat = { x: number; y: number; delay: number; flip: boolean };
export type AdventureLandscapeOverlay = { sparkles: AdventureSparkle[]; boats: AdventureBoat[] };

type Kind = "lesson" | "practice" | "checkpoint" | "boss";
type Theme = { grass: string; light: string; shade: string; trees: readonly [readonly string[], readonly string[]] };

const KINDS: Kind[] = ["lesson", "practice", "checkpoint", "boss"];
const THEMES: Record<Kind, Theme> = {
  lesson: { grass: "#9bde56", light: "#cdf465", shade: "#56b450", trees: [["#165164", "#157964", "#39ac55", "#91db4e"], ["#843563", "#cb4977", "#ff85a1", "#ffc2c4"]] },
  practice: { grass: "#edb445", light: "#ffdf69", shade: "#db8241", trees: [["#933f40", "#cb512d", "#ff8a28", "#ffd342"], ["#843563", "#cb4977", "#ff85a1", "#ffc2c4"]] },
  checkpoint: { grass: "#c2faff", light: "#fffefa", shade: "#72bed6", trees: [["#3b7ea7", "#66b8d9", "#a7e6ff", "#ffffff"], ["#6d79b5", "#98a7e6", "#cfd8ff", "#ffffff"]] },
  boss: { grass: "#8c7ae6", light: "#b9a7ff", shade: "#5a4aa4", trees: [["#3c2c6e", "#5b47a8", "#8f7ae0", "#d6c6ff"], ["#843563", "#cb4977", "#ff85a1", "#ffc2c4"]] },
};
/** Индексы 0–7 — море и берег, 8 — тёмная кромка травы, 9 — трава темы. */
const SEA = ["#27b7d9", "#43d4e4", "#67e8e1", "#91f4de", "#fffdd6", "#ffce7e", "#ffe693", "#fff4ad", "#65ae49"];
const INK = "#332b43";

const kindOf = (kind: string): Kind => (KINDS.includes(kind as Kind) ? (kind as Kind) : "lesson");

function fmix(h: number): number {
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
  return (h ^ h >>> 16) >>> 0;
}
function hashText(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return fmix(h);
}
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Blob = { x: number; y: number; rx: number; ry: number; kind: Kind; seed: number; node?: AdventurePoint };
type Tree = { x: number; y: number; colors: readonly string[] };

const packed = new Map<string, number>();
const LITTLE_ENDIAN = new Uint32Array(new Uint8Array([1, 0, 0, 0]).buffer)[0] === 1;
function pack(hex: string): number {
  const cached = packed.get(hex);
  if (cached !== undefined) return cached;
  const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
  const value = LITTLE_ENDIAN ? ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0 : ((r << 24) | (g << 16) | (b << 8) | 255) >>> 0;
  packed.set(hex, value);
  return value;
}

/**
 * Рисует пиксельный архипелаг курса. Внутреннее разрешение — половина мирового,
 * поэтому каждый «арт-пиксель» занимает 2×2 мировых пикселя (как в референсе).
 * Возвращает координаты блёсток и лодок для DOM-оверлеев (в мировых пикселях).
 */
export function drawAdventureLandscape(canvas: HTMLCanvasElement, map: AdventureMap): AdventureLandscapeOverlay {
  const W = Math.max(2, Math.ceil(map.width / 2)), H = Math.max(2, Math.ceil(map.height / 2));
  canvas.width = W; canvas.height = H;
  const c = canvas.getContext("2d");
  const empty: AdventureLandscapeOverlay = { sparkles: [], boats: [] };
  if (!c) return empty;

  // 1. Острова: эллипсы вокруг узлов + небольшие декоративные островки.
  const blobs: Blob[] = [];
  for (const point of map.points) {
    const kind = kindOf(point.node.kind);
    const h = hashText("island:" + point.node.id);
    const rx = kind === "boss" ? 82 + (h % 6) : kind === "checkpoint" ? 56 + (h % 6) : 68 + (h % 8);
    const ry = kind === "boss" ? 68 + ((h >>> 8) % 5) : 58 + ((h >>> 8) % 8);
    blobs.push({ x: point.x / 2, y: point.y / 2 + 8, rx, ry, kind, seed: h, node: point });
  }
  const nodeBlobs = [...blobs];
  const decorations: Blob[] = [];
  const rand = seeded(20261230);
  for (let tries = 0; tries < 500 && decorations.length < 11; tries++) {
    const x = 26 + rand() * (W - 52), y = 26 + rand() * (H - 52);
    const r = 9 + rand() * 10, rx = r * 1.3, ry = r * 0.62;
    if (nodeBlobs.some((b) => Math.hypot((x - b.x) / (b.rx + rx + 16), (y - b.y) / (b.ry + ry + 22)) < 1)) continue;
    if (decorations.some((b) => Math.hypot((x - b.x) / (b.rx + rx + 10), (y - b.y) / (b.ry + ry + 10)) < 1)) continue;
    const kinds: Kind[] = ["lesson", "practice", "checkpoint"];
    decorations.push({ x, y, rx, ry, kind: kinds[Math.floor(rand() * kinds.length)], seed: Math.floor(rand() * 1e9) });
  }
  const allBlobs = [...nodeBlobs, ...decorations];

  // 2. Поле высот суши: максимум подписанного расстояния до берега эллипсов.
  const coast = new Int16Array(W * H).fill(-999);
  const themeAt = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let best = -999, bestBlob: Blob | null = null;
      for (const b of allBlobs) {
        const nx = (x - b.x) / b.rx, ny = (y - b.y) / b.ry;
        if (nx < -1.3 || nx > 1.3 || ny < -1.3 || ny > 1.3) continue;
        const dist = Math.sqrt(nx * nx + ny * ny);
        if (dist > 1.3) continue;
        const edge = (1 - dist) * Math.min(b.rx, b.ry);
        if (edge > best) { best = edge; bestBlob = b; }
      }
      if (!bestBlob) continue;
      const d = best + 3 * Math.sin(x * 0.12 + y * 0.05) + 2 * Math.cos(y * 0.23 + x * 0.08) + 1.2 * Math.cos(x * 0.38 + y * 0.31);
      coast[y * W + x] = Math.max(-999, Math.min(300, Math.round(d)));
      themeAt[y * W + x] = KINDS.indexOf(bestBlob.kind);
    }
  }

  // 3. Пиксели суши, берега, моря, травы и обрывов.
  const image = c.createImageData(W, H);
  const pixels = new Uint32Array(image.data.buffer);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = y * W + x, d = coast[idx];
      if (d === -999) { pixels[idx] = pack(SEA[0]); continue; }
      const k = d < -18 ? 0 : d < -10 ? 1 : d < -6 ? 2 : d < -2 ? 3 : d < 0 ? 4 : d < 3 ? 5 : d < 6 ? 6 : d < 8 ? 7 : d < 10 ? 8 : 9;
      const theme = THEMES[KINDS[themeAt[idx]]];
      let color: string;
      if (d > 0 && d < 10 && y >= 7 && coast[idx - 7 * W] > 10) {
        color = d < 3 ? "#a95d39" : x % 9 < 3 ? "#cf7740" : "#e89550";
      } else if (k === 8) color = theme.shade;
      else if (k >= 9) color = theme.grass;
      else color = SEA[k];
      pixels[idx] = pack(color);
    }
  }
  c.putImageData(image, 0, 0);

  // 4. Текстура: рябь на воде, травинки, цветы и светлые блики в траве.
  const tex = seeded(987654321);
  const marks = Math.round(W * H * 0.034);
  for (let i = 0; i < marks; i++) {
    const x = Math.floor(tex() * W), y = Math.floor(tex() * H), idx = y * W + x, d = coast[idx];
    if (d < -3) {
      c.fillStyle = tex() < 0.5 ? "rgba(255,255,255,.32)" : "rgba(12,118,176,.32)";
      const len = 2 + Math.floor(tex() * 4);
      c.fillRect(x, y, Math.min(len, W - x), 1);
    } else if (d > 13) {
      const theme = THEMES[KINDS[themeAt[idx]]], r = tex();
      if (r < 0.06) {
        c.fillStyle = "#fffbe0"; c.fillRect(x, y, 1, 1);
        if (x + 1 < W) { c.fillStyle = "#ff9bc2"; c.fillRect(x + 1, y, 1, 1); }
      } else if (r < 0.52) {
        c.fillStyle = theme.light; c.fillRect(x, y, 2, 1); if (x + 1 < W && y > 0) c.fillRect(x + 1, y - 1, 1, 1);
      } else if (r < 0.9) {
        c.fillStyle = theme.shade; c.fillRect(x, y, 2, 1);
      } else {
        c.fillStyle = "rgba(255,255,255,.5)"; c.fillRect(x, y, 1, 1);
      }
    }
  }

  const triangle = (cx: number, top: number, width: number, height: number, color: string) => {
    c.fillStyle = color;
    for (let j = 0; j < height; j++) {
      const half = Math.round((width / 2) * (j + 1) / height);
      c.fillRect(cx - half, top + j, half * 2 + 1, 1);
    }
  };
  const ellipse = (cx: number, cy: number, w: number, h: number, color: string) => {
    c.fillStyle = color;
    for (let j = -h; j <= h; j++) {
      const half = Math.round(w * Math.sqrt(Math.max(0, 1 - (j * j) / (h * h))));
      c.fillRect(Math.round(cx) - half, Math.round(cy) + j, half * 2 + 1, 1);
    }
  };
  const peak = (cx: number, baseY: number, height: number, snow: string, rock: string, shade: string) => {
    const halfMax = height * 0.64;
    for (let j = 0; j < height; j++) {
      const half = Math.round(halfMax * j / height);
      c.fillStyle = j < height * 0.36 ? snow : rock;
      c.fillRect(cx - half, baseY - height + j, half * 2 + 1, 1);
      c.fillStyle = shade;
      c.fillRect(cx + Math.floor(half * 0.35), baseY - height + j, Math.max(0, half - Math.floor(half * 0.35)), 1);
    }
  };
  const flagColors = (status: string): [string, string] | null => status === "completed" ? ["#37d67a", "#9bf3bc"] : status === "locked" ? null : ["#ffd23e", "#fff5b0"];
  const drawFlag = (x: number, topY: number, colors: [string, string]) => {
    c.fillStyle = INK; c.fillRect(x - 1, topY, 3, 15);
    c.fillStyle = INK; c.fillRect(x, topY - 1, 13, 10);
    c.fillStyle = colors[0]; c.fillRect(x + 1, topY, 11, 8);
    c.fillStyle = colors[1]; c.fillRect(x + 2, topY + 1, 8, 2);
  };
  const drawTree = (x: number, y: number, colors: readonly string[]) => {
    c.globalAlpha = 0.22; ellipse(x + 5, y + 16, 13, 4, "#103f4a"); c.globalAlpha = 1;
    c.fillStyle = colors[0]; c.fillRect(x - 3, y + 2, 6, 15);
    ellipse(x, y - 3, 11, 11, colors[1]);
    ellipse(x - 6, y - 9, 7, 8, colors[2]);
    ellipse(x + 7, y - 1, 7, 8, colors[1]);
    ellipse(x + 1, y - 15, 9, 8, colors[2]);
    ellipse(x - 3, y - 11, 5, 5, colors[3]);
    ellipse(x + 6, y - 4, 4, 4, colors[3]);
  };

  // 5. Вершины гор за замками и башнями.
  for (const b of nodeBlobs) {
    if (!b.node) continue;
    if (b.kind === "checkpoint") {
      peak(Math.round(b.x - 30), Math.round(b.y - 8), 34, "#fffefa", "#9fb6d9", "#7791bd");
      peak(Math.round(b.x + 30), Math.round(b.y - 14), 44, "#fffefa", "#b7cbe6", "#8aa5cc");
    } else if (b.kind === "boss") {
      peak(Math.round(b.x - 40), Math.round(b.y - 6), 42, "#e6dcff", "#6f5dc0", "#57479d");
      peak(Math.round(b.x + 38), Math.round(b.y - 18), 54, "#f1ebff", "#7c6ad1", "#6250ae");
      peak(Math.round(b.x - 70), Math.round(b.y + 2), 28, "#d9ceff", "#6454b4", "#4f4096");
    }
  }

  // 6. Главная дорожка идёт в порядке занятий. Зависимости ниже добавляют ответвления.
  const byId = new Map(map.points.map((point) => [point.node.id, point]));
  const orderedPoints = [...map.points].sort((a, b) => a.node.position - b.node.position || a.node.id.localeCompare(b.node.id));
  const mainLinks = new Set<string>();
  const drawLink = (source: AdventurePoint, target: AdventurePoint, mainRoute: boolean) => {
    const sx = source.x / 2, sy = source.y / 2 + 7, tx = target.x / 2, ty = target.y / 2 + 7;
    const dx = tx - sx, dy = ty - sy, length = Math.hypot(dx, dy);
    if (length < 1) return;
    const bend = mainRoute ? ((hashText(source.node.id + ">" + target.node.id) % 5) - 2) * 2.4 : ((hashText(source.node.id + ">" + target.node.id) % 13) - 6) * 2.1;
    const mx = (sx + tx) / 2 - (dy / length) * bend, my = (sy + ty) / 2 + (dx / length) * bend + 6;
    const steps = Math.max(4, Math.ceil(length * 1.7));
    const points: [number, number, boolean][] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps, a = (1 - t) * (1 - t), bq = 2 * (1 - t) * t, d = t * t;
      const x = Math.round(a * sx + bq * mx + d * tx), y = Math.round(a * sy + bq * my + d * ty);
      if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) continue;
      points.push([x, y, coast[y * W + x] < 13]);
    }
    const active = source.status !== "locked" && target.status !== "locked";
    c.fillStyle = mainRoute ? (active ? "#67413a" : "#92776d") : (active ? "#805149" : "#a58c80");
    for (const [x, y] of points) c.fillRect(x - (mainRoute ? 2 : 1), y - (mainRoute ? 2 : 1), mainRoute ? 5 : 3, mainRoute ? 5 : 3);
    for (let i = 0; i < points.length; i++) {
      const [x, y, bridge] = points[i];
      if (mainRoute) c.fillStyle = active ? (bridge ? (i % 9 < 2 ? "#743b32" : "#f6a552") : "#ffdf89") : (bridge ? "#bfa18c" : "#e8c79e");
      else c.fillStyle = active ? (bridge ? "#d79e55" : "#f4d28d") : "#d3bca7";
      c.fillRect(x - (mainRoute ? 1 : 0), y - (mainRoute ? 1 : 0), mainRoute ? 3 : 2, mainRoute ? 3 : 2);
    }
    if (mainRoute && active) {
      c.fillStyle = "#fff3c4";
      for (let i = 2; i < points.length; i += 9) { const [x, y] = points[i]; c.fillRect(x, y - 1, 2, 2); }
    }
  };
  for (let index = 1; index < orderedPoints.length; index++) {
    const source = orderedPoints[index - 1], target = orderedPoints[index];
    mainLinks.add(`${source.node.id}>${target.node.id}`);
    drawLink(source, target, true);
  }
  for (const target of map.points) {
    for (const prerequisiteId of target.node.prerequisiteNodeIds) {
      const source = byId.get(prerequisiteId);
      if (!source) continue;
      if (mainLinks.has(`${source.node.id}>${target.node.id}`)) continue;
      drawLink(source, target, false);
    }
  }

  // 7. Деревья по периметру островов (сортируем по Y, чтобы кроны перекрывались естественно).
  const trees: Tree[] = [];
  const occupied = (x: number, y: number) => trees.some((t) => Math.abs(t.x - x) < 13 && Math.abs(t.y - y) < 10);
  for (const b of nodeBlobs) {
    if (!b.node) continue;
    const r = seeded(b.seed ^ 0x5bd1e995);
    const theme = THEMES[b.kind];
    const want = b.kind === "boss" ? 14 : 12;
    let placed = 0;
    for (let tries = 0; tries < 90 && placed < want; tries++) {
      const angle = r() * Math.PI * 2, radius = 0.7 + r() * 0.28;
      const x = Math.round(b.x + Math.cos(angle) * b.rx * radius);
      const y = Math.round(b.y + Math.sin(angle) * b.ry * radius);
      if (x < 12 || y < 26 || x >= W - 12 || y >= H - 8) continue;
      if (coast[y * W + x] < 13) continue;
      if (map.points.some((p) => Math.abs(x - p.x / 2) < 34 && y > p.y / 2 - 24 && y < p.y / 2 + 16)) continue;
      if (occupied(x, y)) continue;
      const pink = r() < 0.2;
      trees.push({ x, y, colors: theme.trees[pink ? 1 : 0] });
      placed++;
    }
  }
  // Несколько деревьев и на декоративных островках, чтобы архипелаг не выглядел пустым.
  for (const b of decorations) {
    if (b.rx < 14) continue;
    for (let i = 0; i < 2; i++) {
      const x = Math.round(b.x + (i === 0 ? -b.rx * 0.35 : b.rx * 0.38)), y = Math.round(b.y - 2 + i * 3);
      if (coast[y * W + x] > 3) trees.push({ x, y, colors: THEMES[b.kind].trees[i === 0 ? 0 : 1] });
    }
  }
  trees.sort((a, b) => a.y - b.y);
  for (const tree of trees) drawTree(tree.x, tree.y, tree.colors);

  // 8. Здания по типам узлов.
  const glow = (status: string) => status === "locked" ? "#7f8ea3" : "#ffc83d";
  for (const point of nodeBlobs) {
    const p = point.node;
    if (!p) continue;
    const status = p.status;
    const muted = status === "locked";
    const px = Math.round(point.x), py = Math.round(point.y), bottom = py + 9;
    const kind = point.kind;
    c.globalAlpha = 0.2; ellipse(px, bottom + 1, kind === "boss" ? 34 : 26, 4, "#102f3a"); c.globalAlpha = 1;

    if (kind === "lesson") {
      const w = 13, h = 17, roofH = 15;
      const wall = muted ? "#b9b3ab" : "#ffe8ba", shade = muted ? "#99938f" : "#e8b27a";
      const roof = muted ? "#88839a" : (p.node.id.charCodeAt(0) % 2 ? "#f25f4c" : "#ff7a3d"), roofLight = muted ? "#a5a0b4" : "#ffb199";
      c.fillStyle = INK; c.fillRect(px - w - 1, bottom - h - 1, 2 * w + 2, h + 2);
      c.fillStyle = wall; c.fillRect(px - w, bottom - h, 2 * w, h);
      c.fillStyle = shade; c.fillRect(px + w - 5, bottom - h, 5, h);
      triangle(px, bottom - h - roofH - 2, 2 * (w + 8), roofH + 2, INK);
      triangle(px, bottom - h - roofH - 1, 2 * (w + 5), roofH, roof);
      c.fillStyle = roofLight;
      for (let j = 3; j < roofH - 3; j += 2) {
        const half = Math.round((w + 3) * (j + 1) / roofH);
        c.fillRect(px - half + 2, bottom - h - roofH - 1 + j, 2, 1);
      }
      c.fillStyle = "#8d5748"; c.fillRect(px + w - 5, bottom - h - roofH - 5, 6, 10);
      c.fillStyle = "#5a3a3a"; c.fillRect(px + w - 6, bottom - h - roofH - 6, 8, 3);
      c.fillStyle = "#4b345e"; c.fillRect(px - 4, bottom - 8, 8, 8);
      c.fillStyle = "#7a5a9a"; c.fillRect(px - 2, bottom - 6, 2, 2);
      const win = glow(status);
      c.fillStyle = INK; c.fillRect(px - w + 2, bottom - h + 3, 6, 6); c.fillRect(px + w - 8, bottom - h + 3, 6, 6);
      c.fillStyle = win; c.fillRect(px - w + 3, bottom - h + 4, 4, 4); c.fillRect(px + w - 7, bottom - h + 4, 4, 4);
      if (!muted) { c.fillStyle = "#fff7d6"; c.fillRect(px - w + 3, bottom - h + 4, 2, 2); c.fillRect(px + w - 7, bottom - h + 4, 2, 2); }
      const flag = flagColors(status);
      if (flag) drawFlag(px + w - 4, bottom - h - roofH - 16, flag);
    } else if (kind === "practice") {
      const w = 15, h = 15, roofH = 13;
      const wall = muted ? "#b6b0a8" : "#ffdca2", shade = muted ? "#96918a" : "#dfa266";
      const roof = muted ? "#878a99" : "#1fae8f", roofLight = muted ? "#a4a7b5" : "#7fe3c2";
      c.fillStyle = INK; c.fillRect(px - w - 1, bottom - h - 1, 2 * w + 2, h + 2);
      c.fillStyle = wall; c.fillRect(px - w, bottom - h, 2 * w, h);
      c.fillStyle = shade; c.fillRect(px + w - 6, bottom - h, 6, h);
      triangle(px, bottom - h - roofH - 2, 2 * (w + 9), roofH + 2, INK);
      triangle(px, bottom - h - roofH - 1, 2 * (w + 6), roofH, roof);
      c.fillStyle = roofLight;
      for (let j = 3; j < roofH - 2; j += 2) {
        const half = Math.round((w + 4) * (j + 1) / roofH);
        c.fillRect(px - half + 2, bottom - h - roofH - 1 + j, 3, 1);
      }
      // Мельничное колесо на фасаде — примета мастерской.
      c.fillStyle = INK; c.fillRect(px - w + 2, bottom - h + 3, 7, 7);
      c.fillStyle = muted ? "#8a93a6" : "#ffe07a"; c.fillRect(px - w + 3, bottom - h + 4, 5, 5);
      c.fillStyle = INK; ellipse(px + 7, bottom - 9, 8, 8, INK); ellipse(px + 7, bottom - 9, 6, 6, "#c98a4b");
      c.fillStyle = "#ffe6b5"; c.fillRect(px + 6, bottom - 10, 3, 3);
      c.fillStyle = "#6b4426"; c.fillRect(px + 7, bottom - 16, 1, 13); c.fillRect(px + 1, bottom - 10, 13, 1);
      c.fillStyle = "#3a2d4d"; c.fillRect(px - 9, bottom - 8, 7, 8);
      const flag = flagColors(status);
      if (flag) drawFlag(px + 4, bottom - h - roofH - 13, flag);
    } else if (kind === "checkpoint") {
      const stone = muted ? "#b0b4c0" : "#dbe9f6", side = muted ? "#8e93a4" : "#9dbad6";
      const roof = muted ? "#8a8ba0" : "#5b7fe0", roofLight = muted ? "#a6a8bb" : "#9ab6ff";
      // Нижний ярус.
      c.fillStyle = INK; c.fillRect(px - 14, bottom - 20, 28, 20);
      c.fillStyle = stone; c.fillRect(px - 12, bottom - 19, 24, 18);
      c.fillStyle = side; c.fillRect(px + 6, bottom - 19, 6, 18);
      c.fillStyle = side;
      for (let row = 0; row < 3; row++) c.fillRect(px - 11, bottom - 15 + row * 5, 22, 1);
      // Верхний ярус.
      c.fillStyle = INK; c.fillRect(px - 11, bottom - 36, 22, 18);
      c.fillStyle = stone; c.fillRect(px - 9, bottom - 34, 18, 15);
      c.fillStyle = side; c.fillRect(px + 4, bottom - 34, 5, 15);
      c.fillStyle = INK; c.fillRect(px - 13, bottom - 39, 26, 4);
      c.fillStyle = stone; c.fillRect(px - 12, bottom - 38, 24, 2);
      // Зубцы.
      for (let i = 0; i < 4; i++) { c.fillStyle = INK; c.fillRect(px - 13 + i * 8, bottom - 42, 6, 4); c.fillStyle = stone; c.fillRect(px - 12 + i * 8, bottom - 41, 4, 2); }
      // Коническая крыша.
      triangle(px, bottom - 57, 30, 18, INK);
      triangle(px, bottom - 54, 24, 15, roof);
      c.fillStyle = roofLight; c.fillRect(px - 4, bottom - 52, 2, 8); c.fillRect(px - 2, bottom - 47, 2, 2);
      // Дверь-арка и окна.
      c.fillStyle = "#3a2b5c"; c.fillRect(px - 5, bottom - 13, 10, 13); ellipse(px, bottom - 13, 5, 4, "#3a2b5c");
      c.fillStyle = muted ? "#6f7b90" : "#ffcf4f"; c.fillRect(px - 2, bottom - 31, 4, 6);
      c.fillStyle = INK; c.fillRect(px - 2, bottom - 31, 4, 1);
      const flag = flagColors(status);
      if (flag) drawFlag(px, bottom - 66, flag);
    } else {
      // Крепость-босс: три башни с фиолетовыми шатрами и флагами.
      const wall = muted ? "#b0acb8" : "#ffebc6", shade = muted ? "#918da0" : "#e2b48b";
      const roof = muted ? "#8a8ba0" : "#7a4ad8", roofLight = muted ? "#a9aab9" : "#b995ff";
      for (const dir of [-1, 1]) {
        const tx = px + dir * 24;
        c.fillStyle = INK; c.fillRect(tx - 11, bottom - 20, 22, 20);
        c.fillStyle = wall; c.fillRect(tx - 9, bottom - 18, 18, 17);
        c.fillStyle = shade; c.fillRect(tx + 4, bottom - 18, 5, 17);
        triangle(tx, bottom - 35, 26, 17, INK);
        triangle(tx, bottom - 33, 20, 14, roof);
        c.fillStyle = roofLight; c.fillRect(tx - 3, bottom - 31, 2, 7);
        c.fillStyle = muted ? "#6f7b90" : "#ffcf4f"; c.fillRect(tx - 2, bottom - 15, 4, 6);
        c.fillStyle = INK; c.fillRect(tx - 2, bottom - 15, 4, 1);
      }
      c.fillStyle = INK; c.fillRect(px - 21, bottom - 26, 42, 26);
      c.fillStyle = wall; c.fillRect(px - 19, bottom - 24, 38, 23);
      c.fillStyle = shade; c.fillRect(px + 10, bottom - 24, 9, 23);
      c.fillStyle = shade;
      for (let row = 0; row < 3; row++) c.fillRect(px - 18, bottom - 20 + row * 6, 36, 1);
      // Зубцы и высокий центральный шатёр.
      for (let i = 0; i < 6; i++) { c.fillStyle = INK; c.fillRect(px - 21 + i * 7, bottom - 30, 6, 6); c.fillStyle = wall; c.fillRect(px - 20 + i * 7, bottom - 29, 4, 4); }
      triangle(px, bottom - 47, 40, 22, INK);
      triangle(px, bottom - 44, 34, 20, roof);
      c.fillStyle = roofLight; c.fillRect(px - 5, bottom - 41, 2, 10); c.fillRect(px - 3, bottom - 34, 2, 2);
      // Ворота-арка и окна.
      c.fillStyle = "#2f2648"; c.fillRect(px - 8, bottom - 15, 16, 15); ellipse(px, bottom - 15, 8, 7, "#2f2648");
      c.fillStyle = muted ? "#5d5872" : "#8a63d6"; c.fillRect(px - 6, bottom - 12, 12, 12); ellipse(px, bottom - 12, 6, 5, "#8a63d6");
      c.fillStyle = INK; c.fillRect(px - 2, bottom - 18, 4, 1);
      for (const dx of [-12, 12]) { c.fillStyle = "#ffcf4f"; c.fillRect(px + dx - 2, bottom - 16, 4, 6); c.fillStyle = INK; c.fillRect(px + dx - 2, bottom - 16, 4, 1); }
      const flag = flagColors(status);
      if (flag) { drawFlag(px, bottom - 58, flag); }
    }
  }

  // 9. Блёстки на воде и лодки — координаты для DOM-слоя.
  const overlay = { sparkles: [] as AdventureSparkle[], boats: [] as AdventureBoat[] };
  const pick = seeded(13579);
  for (let tries = 0; tries < 900 && overlay.sparkles.length < 12; tries++) {
    const x = 14 + Math.floor(pick() * (W - 28)), y = 14 + Math.floor(pick() * (H - 28));
    const idx = y * W + x;
    if (coast[idx] > -22 || coast[(y - 6) * W + x] > -16 || coast[(y + 6) * W + x] > -16 || coast[y * W + x - 8] > -16 || coast[y * W + x + 8] > -16) continue;
    const wx = x * 2, wy = y * 2;
    if (overlay.sparkles.some((s) => Math.hypot(s.x - wx, s.y - wy) < 110)) continue;
    overlay.sparkles.push({ x: wx, y: wy, delay: -Math.round(pick() * 32) / 10, size: 16 + (overlay.sparkles.length % 3) * 5 });
  }
  const pickBoat = seeded(24680);
  for (let tries = 0; tries < 1200 && overlay.boats.length < 3; tries++) {
    const x = 22 + Math.floor(pickBoat() * (W - 44)), y = 22 + Math.floor(pickBoat() * (H - 44));
    const idx = y * W + x;
    if (coast[idx] > -26 || coast[(y - 9) * W + x] > -16 || coast[(y + 9) * W + x] > -16 || coast[y * W + x - 12] > -16 || coast[y * W + x + 12] > -16) continue;
    const wx = x * 2, wy = y * 2;
    if (overlay.boats.some((b) => Math.hypot(b.x - wx, b.y - wy) < 280)) continue;
    if (overlay.sparkles.some((s) => Math.hypot(s.x - wx, s.y - wy) < 60)) continue;
    overlay.boats.push({ x: wx, y: wy, delay: -Math.round(pickBoat() * 60) / 10, flip: overlay.boats.length % 2 === 1 });
  }
  return overlay;
}
