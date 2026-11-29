import type { LngLat } from '../types';
import { EXT, globalToLngLat, lngLatToGlobal, lngLatToTile, loadTiles, type DecodedTile, type RoadSeg } from './tiles';
import { costFactor, isAsphalt, isUnknownSurface, legalOf, speedKmh, type Legal, type Vehicle } from './legal';

/**
 * Router terenowy działający w przeglądarce.
 * Sieć dróg budujemy z kafelków wektorowych z korytarza między startem a celem.
 * Kafelki przycinają drogi na granicach i gubią część punktów skrzyżowań,
 * więc ślepe końce dróg "sklejamy" z najbliższym odcinkiem w promieniu ~20 m.
 */

interface Edge { to: number; seg: RoadSeg; legal: Legal }
export interface Graph { coords: Array<[number, number]>; adj: Edge[][] }

const SNAP_UNITS = 60; // ok. 15–25 m w Polsce

export function buildGraph(tiles: DecodedTile[]): Graph {
  const nodes = new Map<number, number>();
  const coords: Array<[number, number]> = [];
  const adj: Edge[][] = [];
  const node = (x: number, y: number) => {
    const k = x * 1e8 + y;
    let v = nodes.get(k);
    if (v === undefined) { v = coords.length; nodes.set(k, v); coords.push([x, y]); adj.push([]); }
    return v;
  };
  for (const t of tiles) for (const s of t.segs) {
    const u = node(s.ax, s.ay), v = node(s.bx, s.by);
    if (u === v) continue;
    const legal = legalOf(s);
    adj[u].push({ to: v, seg: s, legal });
    if (!s.oneway || s.cls === 'track') adj[v].push({ to: u, seg: s, legal });
  }
  snapDeadEnds(coords, adj);
  return { coords, adj };
}

function snapDeadEnds(coords: Array<[number, number]>, adj: Edge[][]) {
  const cell = 128;
  const segs: Array<[number, number, Edge]> = [];
  for (let u = 0; u < adj.length; u++) for (const e of adj[u]) if (u < e.to && !e.seg.bridge) segs.push([u, e.to, e]);
  const grid = new Map<number, number[]>();
  segs.forEach(([a, b], i) => {
    const [ax, ay] = coords[a], [bx, by] = coords[b];
    for (let cx = Math.floor(Math.min(ax, bx) / cell); cx <= Math.floor(Math.max(ax, bx) / cell); cx++)
      for (let cy = Math.floor(Math.min(ay, by) / cell); cy <= Math.floor(Math.max(ay, by) / cell); cy++) {
        const k = cx * 1e6 + cy;
        const list = grid.get(k);
        if (list) list.push(i); else grid.set(k, [i]);
      }
  });
  const ends: number[] = [];
  for (let u = 0; u < adj.length; u++) if (adj[u].length === 1 && !adj[u][0].seg.bridge) ends.push(u);
  for (const u of ends) {
    const [x, y] = coords[u];
    const own = new Set([u, ...adj[u].map((e) => e.to)]);
    let best: { i: number; t: number; px: number; py: number } | null = null;
    let bd = SNAP_UNITS * SNAP_UNITS;
    for (let cx = Math.floor((x - SNAP_UNITS) / cell); cx <= Math.floor((x + SNAP_UNITS) / cell); cx++)
      for (let cy = Math.floor((y - SNAP_UNITS) / cell); cy <= Math.floor((y + SNAP_UNITS) / cell); cy++)
        for (const i of grid.get(cx * 1e6 + cy) ?? []) {
          const [a, b] = segs[i];
          if (a === u || b === u || (own.has(a) && own.has(b))) continue;
          const [ax, ay] = coords[a], [bx, by] = coords[b];
          const dx = bx - ax, dy = by - ay;
          const L = dx * dx + dy * dy || 1;
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L));
          const px = ax + t * dx, py = ay + t * dy;
          const d = (px - x) ** 2 + (py - y) ** 2;
          if (d < bd) { bd = d; best = { i, t, px, py }; }
        }
    if (!best) continue;
    const [a, b, e] = segs[best.i];
    let w: number;
    if (best.t < 0.02) w = a;
    else if (best.t > 0.98) w = b;
    else {
      w = coords.length; coords.push([best.px, best.py]); adj.push([]);
      adj[a].push({ ...e, to: w }); adj[w].push({ ...e, to: a });
      adj[w].push({ ...e, to: b }); adj[b].push({ ...e, to: w });
    }
    const eu = adj[u][0];
    adj[u].push({ ...eu, to: w }); adj[w].push({ ...eu, to: u });
  }
}

/** Odległość w metrach między węzłami (przybliżenie płaskie, wystarczające lokalnie). */
function meters(g: Graph, u: number, v: number): number {
  const [ax, ay] = g.coords[u], [bx, by] = g.coords[v];
  const a = globalToLngLat(ax, ay), b = globalToLngLat(bx, by);
  const r = Math.PI / 180;
  const x = (b[0] - a[0]) * r * Math.cos(((a[1] + b[1]) / 2) * r);
  const y = (b[1] - a[1]) * r;
  return Math.hypot(x, y) * 6371e3;
}

/**
 * Najbliższy węzeł sieci. Domyślnie tylko węzły na drogach, po których wolno jechać:
 * punkt z wyszukiwarki (np. rynek miasta) często leży przy chodniku lub deptaku.
 */
export function nearestNode(g: Graph, p: LngLat, maxMeters = 1500, drivableOnly = true): number {
  const [gx, gy] = lngLatToGlobal(p[0], p[1]);
  let best = -1, bd = Infinity;
  for (let i = 0; i < g.coords.length; i++) {
    if (!g.adj[i].length) continue;
    if (drivableOnly && !g.adj[i].some((e) => e.legal.status !== 'forbidden')) continue;
    const d = (g.coords[i][0] - gx) ** 2 + (g.coords[i][1] - gy) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  if (best < 0 && drivableOnly) return nearestNode(g, p, maxMeters, false);
  if (best < 0) return -1;
  const [lon, lat] = globalToLngLat(g.coords[best][0], g.coords[best][1]);
  const r = Math.PI / 180;
  const dist = Math.hypot((lon - p[0]) * r * Math.cos(lat * r), (lat - p[1]) * r) * 6371e3;
  return dist <= maxMeters ? best : -1;
}

export interface RouteLeg { coords: LngLat[]; seg: RoadSeg; legal: Legal; meters: number; seconds: number }
export interface OffroadRoute {
  legs: RouteLeg[];
  meters: number;
  seconds: number;
  forbiddenMeters: number;
  offroadMeters: number; // drogi polne/leśne/gruntowe
  asphaltMeters: number; // łączniki asfaltowe / publiczne
  unknownMeters: number; // drogi lokalne bez oznaczonej nawierzchni
  longestAsphalt: number;
  byStatus: Record<'ok' | 'road' | 'forbidden', number>;
}

/** A* z kosztem = długość × współczynnik nawierzchni; zakazy wykluczone albo mocno karane. */
export function findRoute(g: Graph, s: number, t: number, vehicle: Vehicle, allowForbidden: boolean): OffroadRoute | null {
  const n = g.coords.length;
  const gs = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const via: Array<Edge | undefined> = new Array(n);
  const heap: Array<[number, number]> = [];
  const push = (x: [number, number]) => {
    heap.push(x);
    let i = heap.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]]; i = m;
      }
    }
    return top;
  };
  gs[s] = 0;
  push([meters(g, s, t), s]);
  const closed = new Uint8Array(n);
  while (heap.length) {
    const [, u] = pop();
    if (closed[u]) continue;
    closed[u] = 1;
    if (u === t) break;
    for (const e of g.adj[u]) {
      let f = costFactor(e.seg, vehicle);
      if (e.legal.status === 'forbidden') { if (!allowForbidden) continue; f *= 40; }
      const ng = gs[u] + meters(g, u, e.to) * f;
      if (ng < gs[e.to]) { gs[e.to] = ng; prev[e.to] = u; via[e.to] = e; push([ng + meters(g, e.to, t), e.to]); }
    }
  }
  if (s !== t && prev[t] === -1) return null;

  const legs: RouteLeg[] = [];
  for (let v = t; v !== s; v = prev[v]) {
    const u = prev[v], e = via[v]!;
    const m = meters(g, u, v);
    const a = globalToLngLat(...g.coords[u]), b = globalToLngLat(...g.coords[v]);
    legs.push({ coords: [a, b], seg: e.seg, legal: e.legal, meters: m, seconds: m / (speedKmh(e.seg, vehicle) / 3.6) });
  }
  legs.reverse();
  // scalanie kolejnych odcinków o tych samych cechach
  const merged: RouteLeg[] = [];
  for (const l of legs) {
    const last = merged[merged.length - 1];
    if (last && last.seg.cls === l.seg.cls && last.seg.surface === l.seg.surface && last.legal.status === l.legal.status && last.legal.reason === l.legal.reason) {
      last.coords.push(l.coords[1]); last.meters += l.meters; last.seconds += l.seconds;
    } else merged.push({ ...l, coords: [...l.coords] });
  }
  const byStatus = { ok: 0, road: 0, forbidden: 0 };
  let offroad = 0, asphalt = 0, unknown = 0, run = 0, longest = 0;
  for (const l of merged) {
    byStatus[l.legal.status] += l.meters;
    if (isAsphalt(l.seg)) { asphalt += l.meters; run += l.meters; longest = Math.max(longest, run); }
    else if (isUnknownSurface(l.seg)) { unknown += l.meters; run = 0; }
    else { offroad += l.meters; run = 0; }
  }
  return {
    legs: merged,
    meters: merged.reduce((a, l) => a + l.meters, 0),
    seconds: merged.reduce((a, l) => a + l.seconds, 0),
    forbiddenMeters: byStatus.forbidden,
    offroadMeters: offroad,
    asphaltMeters: asphalt,
    unknownMeters: unknown,
    longestAsphalt: longest,
    byStatus,
  };
}

/** Kafelki w korytarzu wokół odcinka start–cel. */
export function corridorTiles(a: LngLat, b: LngLat): Array<[number, number]> {
  const r = Math.PI / 180;
  const kmX = 111.32 * Math.cos(((a[1] + b[1]) / 2) * r), kmY = 110.57;
  const lenKm = Math.hypot((b[0] - a[0]) * kmX, (b[1] - a[1]) * kmY);
  const widthKm = Math.max(3, lenKm * 0.22);
  const padLon = widthKm / kmX, padLat = widthKm / kmY;
  const [x0, y1] = lngLatToTile(Math.min(a[0], b[0]) - padLon, Math.min(a[1], b[1]) - padLat);
  const [x1, y0] = lngLatToTile(Math.max(a[0], b[0]) + padLon, Math.max(a[1], b[1]) + padLat);
  const out: Array<[number, number]> = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
    const c = globalToLngLat((x + 0.5) * EXT, (y + 0.5) * EXT);
    // odległość środka kafelka od odcinka a-b (km)
    const px = (c[0] - a[0]) * kmX, py = (c[1] - a[1]) * kmY;
    const dx = (b[0] - a[0]) * kmX, dy = (b[1] - a[1]) * kmY;
    const L = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, (px * dx + py * dy) / L));
    if (Math.hypot(px - t * dx, py - t * dy) <= widthKm + 1.2) out.push([x, y]);
  }
  return out;
}

export const MAX_TILES = 700;

export class RouteError extends Error {}

/** Sklejenie tras kolejnych etapów (A→P1→…→B) w jedną. */
function joinRoutes(parts: OffroadRoute[]): OffroadRoute {
  const legs = parts.flatMap((p) => p.legs);
  const sum = (k: keyof Pick<OffroadRoute, 'meters' | 'seconds' | 'forbiddenMeters' | 'offroadMeters' | 'asphaltMeters' | 'unknownMeters'>) => parts.reduce((a, p) => a + p[k], 0);
  return {
    legs,
    meters: sum('meters'), seconds: sum('seconds'), forbiddenMeters: sum('forbiddenMeters'),
    offroadMeters: sum('offroadMeters'), asphaltMeters: sum('asphaltMeters'), unknownMeters: sum('unknownMeters'),
    longestAsphalt: Math.max(0, ...parts.map((p) => p.longestAsphalt)),
    byStatus: {
      ok: parts.reduce((a, p) => a + p.byStatus.ok, 0),
      road: parts.reduce((a, p) => a + p.byStatus.road, 0),
      forbidden: parts.reduce((a, p) => a + p.byStatus.forbidden, 0),
    },
  };
}

/**
 * Trasa terenowa przez punkty: [start, ...punkty pośrednie, cel].
 * Punkty pośrednie pozwalają poprowadzić trasę drogą, o której wie kierowca,
 * a której router sam by nie wybrał (np. luka w danych mapowych).
 */
export async function planOffroadRoute(
  points: LngLat[], vehicle: Vehicle,
  { onProgress, signal }: { onProgress?: (done: number, total: number) => void; signal?: AbortSignal } = {},
): Promise<{ route: OffroadRoute; usedForbidden: boolean }> {
  if (points.length < 2) throw new RouteError('Podaj start i cel.');
  const keys = new Set<string>();
  const tiles: Array<[number, number]> = [];
  for (let i = 1; i < points.length; i++) for (const t of corridorTiles(points[i - 1], points[i])) {
    const k = `${t[0]}/${t[1]}`;
    if (!keys.has(k)) { keys.add(k); tiles.push(t); }
  }
  if (tiles.length > MAX_TILES) throw new RouteError('Trasa jest za długa do wyznaczenia w terenie (maks. ok. 50–60 km w linii prostej). Podziel ją na krótsze etapy.');
  const decoded = await loadTiles(tiles, onProgress, signal);
  const g = buildGraph(decoded);
  const nodes = points.map((p, i) => {
    const n = nearestNode(g, p);
    if (n < 0) throw new RouteError(i === 0 ? 'W pobliżu punktu startowego nie ma żadnej drogi w danych mapowych.' : i === points.length - 1 ? 'W pobliżu celu nie ma żadnej drogi w danych mapowych.' : `W pobliżu punktu pośredniego nr ${i} nie ma żadnej drogi w danych mapowych.`);
    return n;
  });
  const parts: OffroadRoute[] = [];
  let usedForbidden = false;
  for (let i = 1; i < nodes.length; i++) {
    if (nodes[i] === nodes[i - 1]) continue;
    let r = findRoute(g, nodes[i - 1], nodes[i], vehicle, false);
    if (!r) { r = findRoute(g, nodes[i - 1], nodes[i], vehicle, true); usedForbidden = usedForbidden || !!r; }
    if (!r) throw new RouteError(points.length > 2 ? `Nie udało się połączyć etapu ${i} po drogach z danych mapowych.` : 'Nie udało się połączyć startu z celem po drogach z danych mapowych.');
    parts.push(r);
  }
  if (!parts.length) throw new RouteError('Start i cel są w tym samym miejscu.');
  return { route: joinRoutes(parts), usedForbidden };
}
