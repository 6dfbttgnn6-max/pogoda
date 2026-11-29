import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';

/**
 * Kafelki wektorowe OpenFreeMap (schemat OpenMapTiles, dane © OpenStreetMap, ODbL).
 * Z warstwy `transportation` bierzemy drogi (klasa, nawierzchnia, dostęp),
 * z `landcover` lasy, z `park` parki narodowe i rezerwaty.
 */
export const Z = 14;
export const EXT = 4096;
const N = 2 ** Z;
const TILEJSON = 'https://tiles.openfreemap.org/planet';

export type Ring = Array<{ x: number; y: number }>;

export interface RoadSeg {
  /** współrzędne globalne (jednostki kafelka z14) */
  ax: number; ay: number; bx: number; by: number;
  cls: string;
  subclass: string | null;
  surface: string | null;
  access: string | null;
  bridge: boolean;
  oneway: boolean;
  zone: 'none' | 'forest' | 'protected';
  zoneName: string | null;
}

export interface DecodedTile { x: number; y: number; segs: RoadSeg[] }

let template: Promise<string> | null = null;
function tileTemplate(): Promise<string> {
  template ??= fetch(TILEJSON)
    .then((r) => { if (!r.ok) throw new Error('Serwer map jest niedostępny.'); return r.json(); })
    .then((j: { tiles: string[] }) => j.tiles[0])
    .catch((e) => { template = null; throw e; });
  return template;
}

export function lngLatToTile(lon: number, lat: number): [number, number] {
  const r = (lat * Math.PI) / 180;
  return [Math.floor(((lon + 180) / 360) * N), Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * N)];
}
export function lngLatToGlobal(lon: number, lat: number): [number, number] {
  const r = (lat * Math.PI) / 180;
  return [((lon + 180) / 360) * N * EXT, ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * N * EXT];
}
export function globalToLngLat(gx: number, gy: number): [number, number] {
  const lon = (gx / (N * EXT)) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * gy) / (N * EXT);
  return [lon, (180 / Math.PI) * Math.atan(Math.sinh(n))];
}

function inRings(rings: Ring[], x: number, y: number): boolean {
  let ins = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i], b = r[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) ins = !ins;
  }
  return ins;
}

/** Dekodowanie jednego kafelka do listy odcinków dróg z przypisaną strefą (las / obszar chroniony). */
export function decodeTile(buf: ArrayBuffer, x: number, y: number): DecodedTile {
  const vt = new VectorTile(new Pbf(new Uint8Array(buf)));
  const forests: Ring[][] = [];
  const protectedAreas: Array<{ rings: Ring[]; name: string | null }> = [];
  const lc = vt.layers.landcover;
  if (lc) for (let i = 0; i < lc.length; i++) {
    const f = lc.feature(i);
    if (f.properties.class === 'wood') forests.push(f.loadGeometry() as Ring[]);
  }
  const pk = vt.layers.park;
  if (pk) for (let i = 0; i < pk.length; i++) {
    const f = pk.feature(i);
    if (f.type === 3 && (f.properties.class === 'national_park' || f.properties.class === 'nature_reserve')) {
      protectedAreas.push({ rings: f.loadGeometry() as Ring[], name: (f.properties['name:pl'] as string) || (f.properties.name as string) || null });
    }
  }
  const segs: RoadSeg[] = [];
  const T = vt.layers.transportation;
  if (T) for (let i = 0; i < T.length; i++) {
    const f = T.feature(i);
    if (f.type !== 2) continue;
    const p = f.properties;
    const cls = String(p.class ?? '');
    if (!cls || ['rail', 'transit', 'ferry', 'aerialway', 'pier', 'busway'].includes(cls)) continue;
    for (const line of f.loadGeometry()) for (let k = 1; k < line.length; k++) {
      const a = line[k - 1], b = line[k];
      const inA = a.x >= 0 && a.y >= 0 && a.x <= EXT && a.y <= EXT;
      const inB = b.x >= 0 && b.y >= 0 && b.x <= EXT && b.y <= EXT;
      if (!inA && !inB) continue;
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const prot = protectedAreas.find((z) => inRings(z.rings, mx, my));
      const zone = prot ? 'protected' : forests.some((g) => inRings(g, mx, my)) ? 'forest' : 'none';
      segs.push({
        ax: x * EXT + a.x, ay: y * EXT + a.y, bx: x * EXT + b.x, by: y * EXT + b.y,
        cls, subclass: (p.subclass as string) ?? null, surface: (p.surface as string) ?? null,
        access: (p.access as string) ?? null, bridge: p.brunnel === 'bridge' || p.brunnel === 'tunnel',
        oneway: Number(p.oneway) === 1, zone, zoneName: prot?.name ?? null,
      });
    }
  }
  return { x, y, segs };
}

const cache = new Map<string, Promise<DecodedTile>>();

export async function loadTile(x: number, y: number, signal?: AbortSignal): Promise<DecodedTile> {
  const key = `${x}/${y}`;
  let p = cache.get(key);
  if (!p) {
    p = (async () => {
      const tpl = await tileTemplate();
      const res = await fetch(tpl.replace('{z}', String(Z)).replace('{x}', String(x)).replace('{y}', String(y)), { signal });
      if (res.status === 204 || res.status === 404) return { x, y, segs: [] };
      if (!res.ok) throw new Error(`Kafelek mapy niedostępny (${res.status}).`);
      return decodeTile(await res.arrayBuffer(), x, y);
    })();
    p.catch(() => cache.delete(key));
    cache.set(key, p);
    if (cache.size > 1500) cache.delete(cache.keys().next().value!);
  }
  return p;
}

/** Pobranie wielu kafelków z ograniczoną równoległością i raportem postępu. */
export async function loadTiles(list: Array<[number, number]>, onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<DecodedTile[]> {
  const out: DecodedTile[] = new Array(list.length);
  let next = 0, done = 0;
  const worker = async () => {
    while (next < list.length) {
      const k = next++;
      out[k] = await loadTile(list[k][0], list[k][1], signal);
      done++;
      onProgress?.(done, list.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, list.length) }, worker));
  return out;
}
