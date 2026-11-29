// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { acceptPoint, computeStats, fromGpx, toGpx, type Track, type TrackPoint } from './tracks';

const pts: TrackPoint[] = Array.from({ length: 11 }, (_, i) => ({ lat: 53 + i * 0.001, lon: 20, t: i * 10_000, alt: 100 + i }));

describe('statystyki śladu', () => {
  it('liczy dystans, czas i przewyższenie', () => {
    const s = computeStats(pts);
    expect(s.meters).toBeGreaterThan(1100);
    expect(s.meters).toBeLessThan(1120);
    expect(s.seconds).toBe(100);
    expect(s.ascent).toBe(10);
    expect(s.maxKmh).toBeGreaterThan(39);
  });
});

describe('filtr punktów GPS', () => {
  const a: TrackPoint = { lat: 53, lon: 20, t: 0, acc: 5 };
  it('odrzuca niedokładne odczyty', () => expect(acceptPoint(a, { lat: 53.001, lon: 20, t: 10_000, acc: 80 })).toBe(false));
  it('odrzuca drgania w miejscu', () => expect(acceptPoint(a, { lat: 53.00001, lon: 20, t: 5_000, acc: 5 })).toBe(false));
  it('odrzuca skoki GPS', () => expect(acceptPoint(a, { lat: 53.1, lon: 20, t: 10_000, acc: 5 })).toBe(false));
  it('przyjmuje normalny ruch', () => expect(acceptPoint(a, { lat: 53.0002, lon: 20, t: 5_000, acc: 5 })).toBe(true));
});

describe('GPX', () => {
  const track: Track = { id: '1', name: 'Las <Szreńsk> & pola', vehicle: 'quad', notes: 'błoto', createdAt: 0, points: pts, stats: computeStats(pts) };
  it('eksport i import zachowują punkty i nazwę', () => {
    const xml = toGpx(track);
    expect(xml).toContain('&lt;Szreńsk&gt; &amp;');
    const back = fromGpx(xml);
    expect(back.name).toBe('Las <Szreńsk> & pola');
    expect(back.points).toHaveLength(11);
    expect(back.points[3].lat).toBeCloseTo(53.003, 6);
    expect(back.points[3].t).toBe(30_000);
  });
  it('błędny plik daje czytelny błąd', () => {
    expect(() => fromGpx('<gpx></gpx>')).toThrow(/punktów/);
  });
});
