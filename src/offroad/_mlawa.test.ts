import { it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { decodeTile } from './tiles';
import { buildGraph, nearestNode, findRoute } from './router';
const DIR = '/tmp/claude-0/-home-user-pogoda/bf8b0445-450e-5374-bf44-f02dbfd835b4/scratchpad/vt/tilesM';
it('Szreńsk → Mława', () => {
  const tiles = readdirSync(DIR).map((f) => { const [x, y] = f.replace('.pbf', '').split('_').map(Number); const b = readFileSync(DIR + '/' + f); return decodeTile(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, x, y); });
  const g = buildGraph(tiles);
  const s = nearestNode(g, [20.12223, 53.01147]), t = nearestNode(g, [20.3831732, 53.1116182]);
  for (const v of ['quad', 'offroad4x4'] as const) {
    const r = findRoute(g, s, t, v, false)!;
    const by: Record<string, number> = {};
    for (const l of r.legs) { const k = `${l.seg.cls}/${l.seg.surface ?? '-'}`; by[k] = (by[k] ?? 0) + l.meters; }
    console.log(v, (r.meters / 1000).toFixed(1), 'km, teren', Math.round(r.offroadMeters / r.meters * 100) + '%, zakaz', r.forbiddenMeters.toFixed(0), 'm');
    Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 7).forEach(([k, m]) => console.log('   ', k, (m / 1000).toFixed(1), 'km'));
  }
});
