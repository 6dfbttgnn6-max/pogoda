import { globalToLngLat, lngLatToGlobal, lngLatToTile, loadTile } from './tiles';
import { legalOf, type Legal } from './legal';

export interface RoadAt extends Legal { cls: string; surface: string | null; distanceM: number }

/** Najbliższa droga (do ~35 m) w kafelku pod podaną pozycją i jej status prawny. */
export async function roadAt(lon: number, lat: number, maxM = 35): Promise<RoadAt | null> {
  const [tx, ty] = lngLatToTile(lon, lat);
  const tile = await loadTile(tx, ty);
  const [x, y] = lngLatToGlobal(lon, lat);
  let best: (typeof tile.segs)[number] | null = null, bd = Infinity;
  for (const s of tile.segs) {
    const dx = s.bx - s.ax, dy = s.by - s.ay;
    const L = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (y - s.ay) * dy) / L));
    const d = (s.ax + t * dx - x) ** 2 + (s.ay + t * dy - y) ** 2;
    if (d < bd) { bd = d; best = s; }
  }
  if (!best) return null;
  // przeliczenie jednostek kafelka na metry
  const [l2] = globalToLngLat(x + 1, y);
  const mPerUnit = (l2 - lon) * 111320 * Math.cos((lat * Math.PI) / 180);
  const distanceM = Math.sqrt(bd) * mPerUnit;
  if (distanceM > maxM) return null;
  return { ...legalOf(best), cls: best.cls, surface: best.surface, distanceM };
}
