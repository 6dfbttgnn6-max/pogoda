import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';

/**
 * Miejsca dla offroadowców w okolicy:
 * - tory i ośrodki motorowe: wyszukiwarka Photon (obiekty OSM z nazwą),
 * - żwirownie i wyrobiska (landuse=quarry) oraz wzniesienia (mountain_peak): kafelki z11 OpenFreeMap.
 * Dane © OpenStreetMap contributors (ODbL).
 */

export type PlaceKind = 'track' | 'quarry' | 'peak';

export interface OffroadPlace {
  id: string;
  kind: PlaceKind;
  name: string;
  lat: number;
  lon: number;
  distanceKm: number;
  /** wysokość n.p.m. (wzniesienia) */
  ele?: number;
  /** powierzchnia w ha (żwirownie) */
  areaHa?: number;
  detail?: string;
}

export const KIND_LABEL: Record<PlaceKind, string> = { track: 'Tor / ośrodek offroad', quarry: 'Żwirownia / wyrobisko', peak: 'Wzniesienie' };

export const KIND_NOTE: Record<PlaceKind, { status: 'legal' | 'permission' | 'check'; text: string }> = {
  track: { status: 'legal', text: 'Miejsce przeznaczone do jazdy. Sprawdź regulamin, godziny otwarcia i opłaty u zarządcy.' },
  quarry: { status: 'permission', text: 'Teren prywatny lub zakład górniczy: wjazd tylko za zgodą właściciela. Grożą osuwiska skarp i głęboka woda.' },
  peak: { status: 'check', text: 'Wzniesienia często leżą w lesie lub na terenie chronionym. Dojeżdżaj drogami publicznymi lub oznakowanymi.' },
};

const R = Math.PI / 180;
export function distKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const s = Math.sin(((bLat - aLat) * R) / 2) ** 2 + Math.cos(aLat * R) * Math.cos(bLat * R) * Math.sin(((bLon - aLon) * R) / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(s)));
}

const Z = 11;
const EXT = 4096;
const N = 2 ** Z;
const tileOf = (lon: number, lat: number): [number, number] => {
  const r = lat * R;
  return [Math.floor(((lon + 180) / 360) * N), Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * N)];
};
const toLngLat = (x: number, y: number, px: number, py: number): [number, number] => {
  const gx = (x + px / EXT) / N, gy = (y + py / EXT) / N;
  const n = Math.PI - 2 * Math.PI * gy;
  return [gx * 360 - 180, (180 / Math.PI) * Math.atan(Math.sinh(n))];
};

/** Dekodowanie żwirowni i wzniesień z jednego kafelka z11. */
export function decodePlacesTile(buf: ArrayBuffer, x: number, y: number): Array<Omit<OffroadPlace, 'distanceKm'>> {
  const vt = new VectorTile(new Pbf(new Uint8Array(buf)));
  const out: Array<Omit<OffroadPlace, 'distanceKm'>> = [];
  const lu = vt.layers.landuse;
  if (lu) for (let i = 0; i < lu.length; i++) {
    const f = lu.feature(i);
    if (f.properties.class !== 'quarry' || f.type !== 3) continue;
    const rings = f.loadGeometry();
    // każdy pierścień zewnętrzny (dodatnie pole w układzie kafelka) traktujemy jako osobne wyrobisko
    for (const ring of rings) {
      let a = 0, cx = 0, cy = 0;
      for (let k = 0, j = ring.length - 1; k < ring.length; j = k++) {
        const c = ring[j].x * ring[k].y - ring[k].x * ring[j].y;
        a += c; cx += (ring[j].x + ring[k].x) * c; cy += (ring[j].y + ring[k].y) * c;
      }
      if (a <= 0) continue; // dziura
      cx /= 3 * a; cy /= 3 * a;
      const [lon, lat] = toLngLat(x, y, cx, cy);
      const mPerUnit = (40075016.7 * Math.cos(lat * R)) / (N * EXT);
      const areaHa = ((a / 2) * mPerUnit * mPerUnit) / 10_000;
      if (areaHa < 1) continue;
      out.push({ id: `q${lat.toFixed(4)},${lon.toFixed(4)}`, kind: 'quarry', name: 'Żwirownia / wyrobisko', lat, lon, areaHa });
    }
  }
  const mp = vt.layers.mountain_peak;
  if (mp) for (let i = 0; i < mp.length; i++) {
    const f = mp.feature(i);
    const p = f.properties;
    if (p.class !== 'peak' && p.class !== 'volcano') continue;
    const pt = f.loadGeometry()[0]?.[0];
    if (!pt) continue;
    const [lon, lat] = toLngLat(x, y, pt.x, pt.y);
    const name = String(p.name || p['name:pl'] || 'Wzniesienie bez nazwy').split(' / ')[0];
    out.push({ id: `p${lat.toFixed(4)},${lon.toFixed(4)}`, kind: 'peak', name, lat, lon, ele: Number.isFinite(Number(p.ele)) && p.ele !== null && p.ele !== '' ? Math.round(Number(p.ele)) : undefined });
  }
  return out;
}

let tpl: Promise<string> | null = null;
const template = () => (tpl ??= fetch('https://tiles.openfreemap.org/planet').then((r) => r.json()).then((j: { tiles: string[] }) => j.tiles[0]).catch((e) => { tpl = null; throw e; }));
const tileCache = new Map<string, Promise<Array<Omit<OffroadPlace, 'distanceKm'>>>>();

async function placesTile(x: number, y: number, signal?: AbortSignal) {
  const key = `${x}/${y}`;
  let p = tileCache.get(key);
  if (!p) {
    p = (async () => {
      const t = await template();
      const res = await fetch(t.replace('{z}', String(Z)).replace('{x}', String(x)).replace('{y}', String(y)), { signal });
      if (!res.ok) return [];
      return decodePlacesTile(await res.arrayBuffer(), x, y);
    })();
    p.catch(() => tileCache.delete(key));
    tileCache.set(key, p);
  }
  return p;
}

/** Tory i ośrodki motorowe z wyszukiwarki Photon (obiekty z nazwą). */
async function searchTracks(lat: number, lon: number, radiusKm: number, signal?: AbortSignal): Promise<OffroadPlace[]> {
  const dLat = radiusKm / 110.6, dLon = radiusKm / (111.3 * Math.cos(lat * R));
  const bbox = [lon - dLon, lat - dLat, lon + dLon, lat + dLat].map((v) => v.toFixed(4)).join(',');
  const queries = ['tor motocrossowy', 'tor crossowy', 'motocross', 'offroad', 'off-road', 'tor quadowy', 'enduro', '4x4'];
  const MOTOR = /motocross|motocros|cross|off-?road|quad|enduro|4x4|terenow|motor|rajd|crossow/i;
  const results = await Promise.allSettled(queries.map(async (q) => {
    const params = new URLSearchParams({ q, limit: '15', bbox, lat: String(lat), lon: String(lon) });
    const r = await fetch(`https://photon.komoot.io/api/?${params}`, { signal });
    if (!r.ok) return [];
    const j = await r.json() as { features: Array<{ geometry: { coordinates: [number, number] }; properties: Record<string, string> }> };
    return j.features;
  }));
  const seen = new Set<string>();
  const out: OffroadPlace[] = [];
  for (const res of results) {
    if (res.status !== 'fulfilled') continue;
    for (const f of res.value) {
      const p = f.properties;
      const name = p.name ?? '';
      const okType = (p.osm_key === 'highway' && p.osm_value === 'raceway') || ['leisure', 'sport', 'landuse', 'amenity', 'tourism'].includes(p.osm_key);
      if (!okType || !MOTOR.test(`${name} ${p.osm_value}`)) continue;
      if (['shop', 'craft', 'office'].includes(p.osm_key)) continue;
      const [plon, plat] = f.geometry.coordinates;
      const id = `t${plat.toFixed(3)},${plon.toFixed(3)}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const d = distKm(lat, lon, plat, plon);
      if (d > radiusKm * 1.05) continue;
      out.push({ id, kind: 'track', name: name || 'Tor motorowy', lat: plat, lon: plon, distanceKm: d, detail: [p.city || p.village || p.town, p.county].filter(Boolean).join(', ') });
    }
  }
  return out;
}

export async function findPlaces(lat: number, lon: number, radiusKm: number, signal?: AbortSignal): Promise<OffroadPlace[]> {
  const dLat = radiusKm / 110.6, dLon = radiusKm / (111.3 * Math.cos(lat * R));
  const [x0, y0] = tileOf(lon - dLon, lat + dLat);
  const [x1, y1] = tileOf(lon + dLon, lat - dLat);
  const tiles: Array<[number, number]> = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) tiles.push([x, y]);
  const [tileRes, tracks] = await Promise.all([
    Promise.allSettled(tiles.map(([x, y]) => placesTile(x, y, signal))),
    searchTracks(lat, lon, radiusKm, signal).catch(() => [] as OffroadPlace[]),
  ]);
  const raw = tileRes.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  // scalenie fragmentów tego samego wyrobiska z sąsiednich kafelków
  const merged: OffroadPlace[] = [];
  for (const p of raw) {
    const d = distKm(lat, lon, p.lat, p.lon);
    if (d > radiusKm) continue;
    const dup = merged.find((m) => m.kind === p.kind && distKm(m.lat, m.lon, p.lat, p.lon) < (p.kind === 'quarry' ? 0.35 : 0.1));
    if (dup) { if (p.areaHa && dup.areaHa) dup.areaHa += p.areaHa; continue; }
    merged.push({ ...p, distanceKm: d });
  }
  // tory (miejsca przeznaczone do jazdy) zawsze na początku, potem reszta według odległości
  return [...tracks.sort((a, b) => a.distanceKm - b.distanceKm), ...merged.sort((a, b) => a.distanceKm - b.distanceKm)];
}
