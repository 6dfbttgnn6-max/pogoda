import type { TerrainHour } from './forecast';
import type { Vehicle } from './legal';

/**
 * Przejezdność dróg gruntowych (heurystyka).
 * Bierze pod uwagę opad z ostatnich 24/48 h, wilgotność wierzchniej warstwy gleby,
 * zamarznięcie gruntu, roztopy i pokrywę śnieżną. To szacunek, nie pomiar.
 */

export type Pass = 0 | 1 | 2 | 3;
export const PASS_LABEL: Record<Pass, string> = {
  0: 'Przejezdna',
  1: 'Przejezdna z utrudnieniami',
  2: 'Trudna',
  3: 'Nieprzejezdna',
};
export const PASS_SHORT: Record<Pass, string> = { 0: 'Przejezdna', 1: 'Utrudnienia', 2: 'Trudna', 3: 'Nieprzejezdna' };

export interface TerrainState {
  level: Pass;
  reasons: string[];
  rain24: number;
  rain48: number;
  snowCm: number;
  soilTemp: number | null;
  moisture: number | null;
  frozen: boolean;
  thaw: boolean;
  gust: number;
  storm: boolean;
}

const SNOW: Record<Vehicle, [number, number, number]> = {
  quad: [10, 25, 40],
  offroad4x4: [15, 35, 50],
  enduro: [5, 15, 25],
};

const clamp = (n: number): Pass => Math.max(0, Math.min(3, Math.round(n))) as Pass;
const mm = (v: number) => `${v.toFixed(v < 10 ? 1 : 0).replace('.', ',')} mm`;

function sumRain(h: TerrainHour[], i: number, back: number): number {
  let s = 0;
  for (let k = Math.max(0, i - back + 1); k <= i; k++) s += h[k].rain;
  return s;
}

export function assessTerrain(h: TerrainHour[], i: number, vehicle: Vehicle): TerrainState {
  const cur = h[i];
  const rain24 = sumRain(h, i, 24);
  const rain48 = sumRain(h, i, 48);
  const reasons: string[] = [];
  const soilT = cur.soilTemp;
  const minSoil48 = Math.min(...h.slice(Math.max(0, i - 47), i + 1).map((x) => x.soilTemp ?? x.temp));
  const snow24ago = h[Math.max(0, i - 24)].snowDepth;
  const frozen = (soilT ?? cur.temp) <= -1;
  const thaw = !frozen && (soilT ?? cur.temp) > 0.5 && (minSoil48 <= -1 || (snow24ago - cur.snowDepth >= 2 && cur.temp > 0));

  // --- błoto ---
  let mud = rain48 < 3 ? 0 : rain48 < 10 ? 1 : rain48 < 25 ? 2 : 3;
  if (rain24 >= 15) mud = Math.max(mud, 2);
  if (cur.soilMoisture != null) {
    if (cur.soilMoisture >= 0.4) mud += 1;
    else if (cur.soilMoisture < 0.22) mud -= 1;
  }
  if (cur.rain >= 4) mud += 1;
  if (frozen) {
    if (mud > 0) reasons.push('Grunt zamarznięty: twardo, ale kałuże i koleiny mogą być oblodzone.');
    mud = Math.min(mud, 1);
  }
  if (thaw) {
    mud = Math.max(mud, rain48 >= 3 ? 3 : 2);
    reasons.push('Roztopy: rozmarza wierzchnia warstwa gruntu, pod spodem jest jeszcze zmarznięta. Woda nie wsiąka, drogi są bardzo grząskie.');
  }
  mud = clamp(mud);
  if (!thaw && mud >= 1 && !frozen) {
    reasons.push(`Opad w ostatnich 48 h: ${mm(rain48)}${cur.soilMoisture != null ? `, gleba ${cur.soilMoisture >= 0.4 ? 'bardzo mokra' : cur.soilMoisture >= 0.32 ? 'mokra' : 'umiarkowanie wilgotna'}` : ''}. ${mud >= 3 ? 'Głębokie błoto i rozjeżdżone koleiny.' : mud === 2 ? 'Błoto i śliskie podjazdy.' : 'Miejscami błoto i kałuże.'}`);
  }

  // --- śnieg ---
  const [s1, s2, s3] = SNOW[vehicle];
  const snowLvl = cur.snowDepth >= s3 ? 3 : cur.snowDepth >= s2 ? 2 : cur.snowDepth >= s1 ? 1 : 0;
  if (snowLvl) reasons.push(`Pokrywa śnieżna ok. ${Math.round(cur.snowDepth)} cm${cur.snowfall >= 1 ? ', pada śnieg' : ''}.`);

  const level = clamp(Math.max(mud, snowLvl, frozen && rain24 > 0.5 ? 1 : 0));
  if (level === 0) reasons.push(frozen ? 'Grunt zamarznięty i suchy: drogi twarde.' : 'Sucho: drogi gruntowe w dobrym stanie.');

  return {
    level, reasons, rain24, rain48, snowCm: cur.snowDepth, soilTemp: soilT, moisture: cur.soilMoisture,
    frozen, thaw, gust: cur.gust, storm: cur.code >= 95,
  };
}

/** Na drogach utwardzonych błoto nie gra roli, liczy się tylko śnieg. */
export function forSurface(t: TerrainState, paved: boolean, vehicle: Vehicle): Pass {
  if (!paved) return t.level;
  const [s1, s2, s3] = SNOW[vehicle];
  const snow = t.snowCm >= s3 ? 3 : t.snowCm >= s2 ? 2 : t.snowCm >= s1 ? 1 : 0;
  return Math.min(t.level, Math.max(snow, t.level > 0 ? 1 : 0)) as Pass;
}
