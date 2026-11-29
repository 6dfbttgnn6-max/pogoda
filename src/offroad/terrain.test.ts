import { describe, expect, it } from 'vitest';
import { assessTerrain, forSurface } from './trafficability';
import { offroadPrep } from './prep';
import type { TerrainHour } from './forecast';

const H = (o: Partial<TerrainHour> = {}): TerrainHour => ({ time: 0, temp: 8, rain: 0, snowfall: 0, snowDepth: 0, soilTemp: 8, soilMoisture: 0.28, gust: 20, code: 3, ...o });
const series = (n: number, f: (k: number) => Partial<TerrainHour>) => Array.from({ length: n }, (_, k) => H({ time: k * 3_600_000, ...f(k) }));

describe('przejezdność', () => {
  it('sucho: przejezdna', () => {
    const h = series(72, () => ({}));
    expect(assessTerrain(h, 71, 'quad').level).toBe(0);
  });
  it('30 mm w 48 h i mokra gleba: nieprzejezdna', () => {
    const h = series(72, (k) => (k > 30 ? { rain: 0.8, soilMoisture: 0.43 } : {}));
    const t = assessTerrain(h, 71, 'quad');
    expect(t.level).toBe(3);
    expect(t.reasons.join(' ')).toMatch(/błoto/);
  });
  it('umiarkowany deszcz: utrudnienia lub trudna', () => {
    const h = series(72, (k) => (k > 60 ? { rain: 0.6 } : {}));
    expect(assessTerrain(h, 71, 'quad').level).toBeGreaterThanOrEqual(1);
  });
  it('zmarznięty grunt ogranicza błoto', () => {
    const h = series(72, (k) => (k > 30 ? { rain: 0.8, soilTemp: -3, temp: -2 } : { soilTemp: -3, temp: -2 }));
    const t = assessTerrain(h, 71, 'quad');
    expect(t.frozen).toBe(true);
    expect(t.level).toBeLessThanOrEqual(1);
  });
  it('roztopy po mrozie: trudna lub gorzej', () => {
    const h = series(72, (k) => (k < 40 ? { soilTemp: -3, temp: -2 } : { soilTemp: 2, temp: 4, rain: k > 60 ? 0.4 : 0 }));
    const t = assessTerrain(h, 71, 'quad');
    expect(t.thaw).toBe(true);
    expect(t.level).toBeGreaterThanOrEqual(2);
  });
  it('śnieg 20 cm: dla enduro trudniej niż dla 4x4', () => {
    const h = series(10, () => ({ snowDepth: 20, temp: -3, soilTemp: -2 }));
    expect(assessTerrain(h, 9, 'enduro').level).toBeGreaterThan(assessTerrain(h, 9, 'offroad4x4').level);
  });
  it('na asfalcie błoto nie ma znaczenia', () => {
    const h = series(72, (k) => (k > 30 ? { rain: 0.8, soilMoisture: 0.43 } : {}));
    expect(forSurface(assessTerrain(h, 71, 'quad'), true, 'quad')).toBeLessThanOrEqual(1);
  });
});

describe('przygotowanie', () => {
  const dry = assessTerrain(series(72, () => ({})), 71, 'quad');
  const mud = assessTerrain(series(72, (k) => (k > 30 ? { rain: 0.8, soilMoisture: 0.43 } : {})), 71, 'quad');
  const ids = (x: ReturnType<typeof offroadPrep>) => x.map((a) => a.id);
  it('zakaz na trasie jest pierwszym komunikatem', () => {
    const a = offroadPrep({ terrain: dry, vehicle: 'quad', route: { forbiddenMeters: 1200, roadMeters: 0, seconds: 3600, startAt: 0 } });
    expect(a[0].id).toBe('forbidden');
    expect(a[0].law).toMatch(/oznakowanymi/);
  });
  it('błoto: zestaw do wyciągania i opony', () => {
    expect(ids(offroadPrep({ terrain: mud, vehicle: 'offroad4x4' }))).toEqual(expect.arrayContaining(['impassable', 'recovery', 'tyres-mud']));
  });
  it('silny wiatr: nie wjeżdżaj do lasu', () => {
    const windy = { ...dry, gust: 70 };
    expect(ids(offroadPrep({ terrain: windy, vehicle: 'enduro' }))).toContain('wind-forest');
  });
  it('kład na drogach publicznych: informacja o rejestracji', () => {
    const a = offroadPrep({ terrain: dry, vehicle: 'quad', route: { forbiddenMeters: 0, roadMeters: 3000, seconds: 3600, startAt: 0 } });
    expect(a.find((x) => x.id === 'registration')?.law).toMatch(/OC/);
  });
});
