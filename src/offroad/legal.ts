import type { RoadSeg } from './tiles';

/**
 * Status prawny odcinka na podstawie danych mapowych (OSM).
 *
 * Dane nie zawierają informacji o znakach przy wjazdach do lasu ani o własności
 * dróg polnych. Dlatego:
 * - droga leśna (poza drogami publicznymi) = zakaz, chyba że znak dopuszcza ruch
 *   (ustawa o lasach, art. 29),
 * - park narodowy / rezerwat poza drogami publicznymi = zakaz,
 * - droga polna poza lasem = dozwolona z zastrzeżeniem, że może być prywatna.
 */

export type LegalStatus = 'ok' | 'road' | 'forbidden';
export type Vehicle = 'quad' | 'offroad4x4' | 'enduro';

export const VEHICLE_LABEL: Record<Vehicle, string> = { quad: 'Kład', offroad4x4: 'Terenówka 4x4', enduro: 'Enduro' };

/** Klasy OpenMapTiles traktowane jako drogi publiczne (asfalt / gminne). */
const PUBLIC = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor']);
const OFFROAD = new Set(['track', 'service', 'path']);

export interface Legal { status: LegalStatus; reason: string }

export function legalOf(s: Pick<RoadSeg, 'cls' | 'subclass' | 'access' | 'zone' | 'zoneName'>): Legal {
  if (s.access === 'no') return { status: 'forbidden', reason: 'Zakaz wjazdu oznaczony w danych mapowych.' };
  if (s.cls === 'motorway' || s.cls === 'trunk') return { status: 'forbidden', reason: 'Autostrada lub droga ekspresowa: zakaz dla pojazdów wolnobieżnych i terenowych.' };
  if (s.zone === 'protected' && !PUBLIC.has(s.cls)) {
    return { status: 'forbidden', reason: `${s.zoneName ? `${s.zoneName}: ` : ''}park narodowy lub rezerwat. Ruch tylko drogami publicznymi i wyznaczonymi przez dyrekcję.` };
  }
  if (s.cls === 'path') {
    const what = s.subclass === 'cycleway' ? 'Droga rowerowa' : s.subclass === 'footway' || s.subclass === 'pedestrian' || s.subclass === 'steps' ? 'Chodnik lub ścieżka piesza' : 'Ścieżka';
    return { status: 'forbidden', reason: `${what}: przeznaczona dla pieszych lub rowerów, nie dla pojazdów silnikowych.` };
  }
  if (s.zone === 'forest' && OFFROAD.has(s.cls)) {
    return { status: 'forbidden', reason: 'Droga leśna: wjazd pojazdem silnikowym tylko, gdy znak przy wjeździe dopuszcza ruch.' };
  }
  if (PUBLIC.has(s.cls)) return { status: 'road', reason: 'Droga publiczna: pojazd musi być zarejestrowany i ubezpieczony.' };
  return { status: 'ok', reason: 'Droga polna lub gruntowa poza lasem. Może być drogą prywatną: szanuj zakazy właścicieli i uprawy.' };
}

/** Współczynnik kosztu (1 = najbardziej pożądany) dla danego pojazdu. */
export function costFactor(s: Pick<RoadSeg, 'cls' | 'subclass' | 'surface'>, v: Vehicle): number {
  const unpaved = s.surface === 'unpaved';
  switch (s.cls) {
    case 'track': return unpaved || !s.surface ? 1.0 : 1.25;
    case 'service': return unpaved ? 1.2 : 1.6;
    case 'path': return v === 'enduro' ? 2.5 : v === 'quad' ? 4 : 12;
    case 'minor': return unpaved ? 1.4 : 2.0;
    case 'tertiary': return 3.2;
    case 'secondary': return 5;
    case 'primary': return 8;
    case 'motorway': case 'trunk': return 50;
    default: return 3;
  }
}

/** Przybliżona prędkość (km/h) do szacowania czasu przejazdu. */
export function speedKmh(s: Pick<RoadSeg, 'cls' | 'surface'>, v: Vehicle): number {
  const base = v === 'enduro' ? 1.15 : v === 'offroad4x4' ? 0.85 : 1;
  const map: Record<string, number> = { track: 18, service: 22, path: 12, minor: 35, tertiary: 50, secondary: 55, primary: 60 };
  const k = s.surface === 'paved' ? 1.3 : 1;
  return (map[s.cls] ?? 30) * base * (s.cls === 'track' || s.cls === 'service' ? k : 1);
}
