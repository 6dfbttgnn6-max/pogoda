import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decodeTile, lngLatToGlobal, type DecodedTile, type RoadSeg } from './tiles';
import { buildGraph, corridorTiles, findRoute, nearestNode } from './router';
import { legalOf } from './legal';

const DIR = fileURLToPath(new URL('./__fixtures__/', import.meta.url));

function fixtureTiles(): DecodedTile[] {
  return readdirSync(DIR).filter((f) => f.endsWith('.pbf')).map((f) => {
    const [x, y] = f.replace('.pbf', '').split('_').map(Number);
    const b = readFileSync(DIR + f);
    return decodeTile(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, x, y);
  });
}

describe('status prawny odcinka', () => {
  const base = { cls: 'track', subclass: null, access: null, zone: 'none' as const, zoneName: null };
  it('droga polna poza lasem jest dozwolona z zastrzeżeniem', () => expect(legalOf(base).status).toBe('ok'));
  it('droga leśna = zakaz bez znaku', () => {
    const l = legalOf({ ...base, zone: 'forest' });
    expect(l.status).toBe('forbidden');
    expect(l.reason).toMatch(/znak/);
  });
  it('droga publiczna w lesie jest dozwolona', () => expect(legalOf({ ...base, cls: 'tertiary', zone: 'forest' }).status).toBe('road'));
  it('rezerwat = zakaz poza drogami publicznymi', () => expect(legalOf({ ...base, zone: 'protected', zoneName: 'Rezerwat X' }).reason).toMatch(/Rezerwat X/));
  it('ścieżka rowerowa = zakaz', () => expect(legalOf({ ...base, cls: 'path', subclass: 'cycleway' }).status).toBe('forbidden'));
  it('access=no = zakaz', () => expect(legalOf({ ...base, access: 'no' }).status).toBe('forbidden'));
  it('droga w budowie = zakaz', () => expect(legalOf({ ...base, cls: 'secondary_construction' }).status).toBe('forbidden'));
});

describe('router na sztucznej sieci', () => {
  // A ---(las, krótko)--- B   oraz   A ---(pole)--- C ---(pole)--- B
  const P = (lon: number, lat: number) => lngLatToGlobal(lon, lat);
  const seg = (a: [number, number], b: [number, number], zone: RoadSeg['zone']): RoadSeg => ({
    ax: a[0], ay: a[1], bx: b[0], by: b[1], cls: 'track', subclass: null, surface: 'unpaved', access: null,
    bridge: false, oneway: false, zone, zoneName: null,
  });
  const A = P(20, 52), B = P(20.02, 52), C = P(20.01, 52.01);
  const tile: DecodedTile = { x: 0, y: 0, segs: [seg(A, B, 'forest'), seg(A, C, 'none'), seg(C, B, 'none')] };

  it('omija las, gdy istnieje legalny objazd', () => {
    const g = buildGraph([tile]);
    const r = findRoute(g, nearestNode(g, [20, 52]), nearestNode(g, [20.02, 52]), 'quad', false)!;
    expect(r.forbiddenMeters).toBe(0);
    expect(r.meters).toBeGreaterThan(2500);
  });
  it('bez legalnej drogi: brak trasy, a po dopuszczeniu zakazów trasa z czerwonym odcinkiem', () => {
    const g = buildGraph([{ x: 0, y: 0, segs: [seg(A, B, 'forest')] }]);
    const s = nearestNode(g, [20, 52]), t = nearestNode(g, [20.02, 52]);
    expect(findRoute(g, s, t, 'quad', false)).toBeNull();
    const r = findRoute(g, s, t, 'quad', true)!;
    expect(r.forbiddenMeters).toBeGreaterThan(1000);
  });
});

describe('router na prawdziwych kafelkach (okolice Szreńska)', () => {
  const tiles = fixtureTiles();
  it('kafelki zawierają drogi polne i lasy', () => {
    const segs = tiles.flatMap((t) => t.segs);
    expect(segs.some((s) => s.cls === 'track')).toBe(true);
    expect(segs.some((s) => s.zone === 'forest')).toBe(true);
  });
  it('wyznacza trasę terenową bez zakazów', () => {
    const g = buildGraph(tiles);
    const s = nearestNode(g, [20.1222, 53.0115]), t = nearestNode(g, [20.075, 53.01]);
    expect(s).toBeGreaterThanOrEqual(0);
    expect(t).toBeGreaterThanOrEqual(0);
    const r = findRoute(g, s, t, 'quad', false);
    expect(r).not.toBeNull();
    expect(r!.forbiddenMeters).toBe(0);
    expect(r!.offroadMeters).toBeGreaterThan(0);
    expect(r!.meters / 1000).toBeLessThan(10);
  });
  it('asfalt jest wielokrotnie droższy od drogi gruntowej', async () => {
    const { costFactor } = await import('./legal');
    const c = (cls: string, surface: string | null) => costFactor({ cls, subclass: null, surface }, 'quad');
    expect(c('track', null)).toBeLessThan(c('minor', 'unpaved'));
    expect(c('minor', 'unpaved')).toBeLessThan(c('minor', null));
    // nieoznaczona nawierzchnia jest lepsza od pewnego asfaltu
    expect(c('tertiary', null)).toBeLessThan(c('tertiary', 'paved'));
    expect(c('minor', null)).toBeLessThan(c('minor', 'paved'));
    expect(c('tertiary', 'paved') / c('track', null)).toBeGreaterThanOrEqual(10);
  });
  it('cel przy chodniku przypina się do drogi przejezdnej', () => {
    const g = buildGraph(tiles);
    const n = nearestNode(g, [20.1222, 53.0115]);
    expect(g.adj[n].some((e) => e.legal.status !== 'forbidden')).toBe(true);
  });
});

describe('korytarz kafelków', () => {
  it('Szreńsk–Żuromin mieści się w rozsądnej liczbie kafelków', () => {
    const t = corridorTiles([20.12223, 53.01147], [19.9078353, 53.0671703]);
    expect(t.length).toBeGreaterThan(30);
    expect(t.length).toBeLessThan(250);
  });
});

describe('kolory linii', async () => {
  const { lineKind } = await import('./ui');
  it('zakaz = czerwony, gruntowe = zielone, asfalt = niebieski', () => {
    expect(lineKind({ cls: 'track', surface: null }, 'forbidden')).toBe('forbidden');
    expect(lineKind({ cls: 'track', surface: 'paved' }, 'ok')).toBe('dirt');
    expect(lineKind({ cls: 'minor', surface: 'unpaved' }, 'road')).toBe('dirt');
    expect(lineKind({ cls: 'tertiary', surface: 'paved' }, 'road')).toBe('asphalt');
    expect(lineKind({ cls: 'minor', surface: null }, 'road')).toBe('unknown');
    expect(lineKind({ cls: 'tertiary', surface: null }, 'road')).toBe('unknown');
    expect(lineKind({ cls: 'secondary', surface: null }, 'road')).toBe('asphalt');
  });
});
