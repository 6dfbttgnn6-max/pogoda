import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decodePlacesTile, distKm, KIND_NOTE } from './places';

const DIR = fileURLToPath(new URL('./__fixtures__/', import.meta.url));
const f = readdirSync(DIR).find((x) => x.startsWith('places_z11_'))!;
const [, , xs, ys] = f.replace('.pbf', '').split('_');
const b = readFileSync(DIR + f);
const places = decodePlacesTile(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, Number(xs), Number(ys));

describe('miejsca offroad z kafelka (okolice Kielc)', () => {
  it('znajduje wyrobiska z powierzchnią', () => {
    const q = places.filter((p) => p.kind === 'quarry');
    expect(q.length).toBeGreaterThan(3);
    expect(q.every((p) => (p.areaHa ?? 0) >= 1)).toBe(true);
  });
  it('znajduje nazwane wzniesienia z wysokością', () => {
    const k = places.find((p) => p.kind === 'peak' && p.name === 'Karczówka');
    expect(k?.ele).toBe(339);
    expect(distKm(50.8606, 20.5917, k!.lat, k!.lon)).toBeLessThan(3);
  });
  it('wszystkie punkty leżą w okolicy Kielc', () => {
    expect(places.every((p) => distKm(50.85, 20.6, p.lat, p.lon) < 40)).toBe(true);
  });
  it('żwirownie oznaczone jako wymagające zgody', () => {
    expect(KIND_NOTE.quarry.status).toBe('permission');
    expect(KIND_NOTE.quarry.text).toMatch(/zgod/);
  });
});
