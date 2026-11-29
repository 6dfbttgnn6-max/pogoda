import { createStore, del, get, keys, set } from 'idb-keyval';
import type { Vehicle } from './legal';

/** Nagrane ślady GPS: lokalna baza w przeglądarce (IndexedDB). */
export interface TrackPoint { lat: number; lon: number; t: number; alt?: number | null; acc?: number | null; spd?: number | null }
export interface Track {
  id: string;
  name: string;
  vehicle: Vehicle;
  notes: string;
  createdAt: number;
  points: TrackPoint[];
  stats: TrackStats;
}
export interface TrackStats { meters: number; seconds: number; movingSeconds: number; maxKmh: number; ascent: number; forbiddenMeters?: number }

const store = (() => { try { return createStore('pd-offroad', 'tracks'); } catch { return undefined; } })();
const LIVE = '__live__';

export async function listTracks(): Promise<Track[]> {
  try {
    const ks = (await keys(store)).filter((k) => k !== LIVE);
    const all = await Promise.all(ks.map((k) => get<Track>(k, store)));
    return (all.filter(Boolean) as Track[]).sort((a, b) => b.createdAt - a.createdAt);
  } catch { return []; }
}
export async function saveTrack(t: Track): Promise<void> { await set(t.id, t, store); }
export async function deleteTrack(id: string): Promise<void> { await del(id, store); }

/** Bieżące nagrywanie zapisywane na bieżąco (odporność na zamknięcie karty). */
export async function saveLive(points: TrackPoint[]): Promise<void> { try { await set(LIVE, points, store); } catch { /* brak IndexedDB */ } }
export async function loadLive(): Promise<TrackPoint[]> { try { return (await get<TrackPoint[]>(LIVE, store)) ?? []; } catch { return []; } }
export async function clearLive(): Promise<void> { try { await del(LIVE, store); } catch { /* */ } }

export function haversineM(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function computeStats(pts: TrackPoint[]): TrackStats {
  let meters = 0, moving = 0, maxKmh = 0, ascent = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = haversineM(pts[i - 1], pts[i]);
    const dt = (pts[i].t - pts[i - 1].t) / 1000;
    meters += d;
    if (dt > 0) {
      const kmh = (d / dt) * 3.6;
      if (kmh > 2 && dt < 120) moving += dt;
      // pojedyncze skoki GPS powyżej 150 km/h pomijamy przy maksimum
      if (kmh < 150 && dt >= 1) maxKmh = Math.max(maxKmh, kmh);
    }
    const a0 = pts[i - 1].alt, a1 = pts[i].alt;
    if (a0 != null && a1 != null && a1 - a0 > 0 && a1 - a0 < 30) ascent += a1 - a0;
  }
  const seconds = pts.length > 1 ? (pts[pts.length - 1].t - pts[0].t) / 1000 : 0;
  return { meters, seconds, movingSeconds: moving, maxKmh, ascent: Math.round(ascent) };
}

/** Czy dodać nowy punkt: odrzucamy niedokładne odczyty i drgania w miejscu. */
export function acceptPoint(prev: TrackPoint | undefined, p: TrackPoint): boolean {
  if (p.acc != null && p.acc > 50) return false;
  if (!prev) return true;
  const d = haversineM(prev, p);
  const dt = (p.t - prev.t) / 1000;
  if (dt <= 0) return false;
  if ((d / dt) * 3.6 > 180) return false; // skok GPS
  return d >= Math.max(4, (p.acc ?? 10) * 0.5) || dt >= 30;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!);

export function toGpx(t: Track): string {
  const pts = t.points.map((p) =>
    `      <trkpt lat="${p.lat.toFixed(7)}" lon="${p.lon.toFixed(7)}">${p.alt != null ? `<ele>${p.alt.toFixed(1)}</ele>` : ''}<time>${new Date(p.t).toISOString()}</time></trkpt>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Pogoda Offroad" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${esc(t.name)}</name><time>${new Date(t.createdAt).toISOString()}</time></metadata>
  <trk>
    <name>${esc(t.name)}</name>
    ${t.notes ? `<desc>${esc(t.notes)}</desc>` : ''}
    <type>${t.vehicle}</type>
    <trkseg>
${pts}
    </trkseg>
  </trk>
</gpx>
`;
}

/** Import GPX (ślady trk/trkpt lub trasy rte/rtept). Używa DOMParser. */
export function fromGpx(xml: string, parser: { parseFromString(s: string, type: string): Document } = new DOMParser()): { name: string; points: TrackPoint[] } {
  const doc = parser.parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('Plik nie jest poprawnym plikiem GPX.');
  const nodes = [...Array.from(doc.getElementsByTagName('trkpt')), ...Array.from(doc.getElementsByTagName('rtept'))];
  if (!nodes.length) throw new Error('Plik GPX nie zawiera punktów trasy.');
  const base = Date.now();
  const points = nodes.map((n, i) => {
    const ele = n.getElementsByTagName('ele')[0]?.textContent;
    const time = n.getElementsByTagName('time')[0]?.textContent;
    const t = time ? Date.parse(time) : NaN;
    return { lat: Number(n.getAttribute('lat')), lon: Number(n.getAttribute('lon')), t: Number.isFinite(t) ? t : base + i * 1000, alt: ele ? Number(ele) : null };
  }).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180);
  const name = doc.getElementsByTagName('name')[0]?.textContent?.trim() || 'Zaimportowana trasa';
  return { name: name.slice(0, 120), points };
}
