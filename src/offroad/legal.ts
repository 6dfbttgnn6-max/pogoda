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
  if (s.cls.endsWith('_construction')) return { status: 'forbidden', reason: 'Droga w budowie: wjazd na plac budowy jest zabroniony.' };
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

/**
 * Współczynnik kosztu (1 = najbardziej pożądany) dla danego pojazdu.
 * Asfalt i drogi publiczne są bardzo drogie: router użyje ich tylko jako łączników
 * między drogami gruntowymi, gdy innego połączenia nie ma (np. most na rzece).
 */
export function costFactor(s: Pick<RoadSeg, 'cls' | 'subclass' | 'surface'>, v: Vehicle): number {
  const unpaved = s.surface === 'unpaved';
  switch (s.cls) {
    case 'track': return unpaved || !s.surface ? 1.0 : 1.3;
    case 'service': return unpaved ? 1.15 : 6;
    case 'path': return v === 'enduro' ? 2.5 : v === 'quad' ? 4 : 12;
    // nawierzchnia nieoznaczona w OSM: na wsiach często szuter lub grunt, więc lepsza niż pewny asfalt
    case 'minor': return unpaved ? 1.2 : s.surface === 'paved' ? 9 : 2.2;
    case 'tertiary': return unpaved ? 1.5 : s.surface === 'paved' ? 14 : 3.5;
    case 'secondary': return 22;
    case 'primary': return 32;
    case 'motorway': case 'trunk': return 200;
    default: return unpaved ? 1.5 : 10;
  }
}

/** Czy odcinek to pewny asfalt (łącznik), a nie droga gruntowa lub o nieznanej nawierzchni. */
export function isAsphalt(s: Pick<RoadSeg, 'cls' | 'surface'>): boolean {
  if (s.surface === 'unpaved') return false;
  if (s.cls === 'track' || s.cls === 'path') return false;
  return s.surface === 'paved' || ['secondary', 'primary', 'trunk', 'motorway'].includes(s.cls);
}

/** Droga lokalna lub powiatowa bez oznaczonej nawierzchni: może być gruntowa, szutrowa albo asfaltowa. */
export function isUnknownSurface(s: Pick<RoadSeg, 'cls' | 'surface'>): boolean {
  return !s.surface && ['minor', 'tertiary', 'service'].includes(s.cls);
}

/** Przybliżona prędkość (km/h) do szacowania czasu przejazdu. */
export function speedKmh(s: Pick<RoadSeg, 'cls' | 'surface'>, v: Vehicle): number {
  const base = v === 'enduro' ? 1.15 : v === 'offroad4x4' ? 0.85 : 1;
  const map: Record<string, number> = { track: 18, service: 22, path: 12, minor: 35, tertiary: 50, secondary: 55, primary: 60 };
  const k = s.surface === 'paved' ? 1.3 : 1;
  return (map[s.cls] ?? 30) * base * (s.cls === 'track' || s.cls === 'service' ? k : 1);
}
