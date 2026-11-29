import { isDemo } from '../data/demo';

/**
 * Prognoza dla terenu: Open-Meteo (darmowe API tylko do użytku niekomercyjnego, dane CC BY 4.0).
 * Pobieramy 3 doby wstecz (opady w gruncie), 3 doby naprzód oraz wschód/zachód słońca.
 */
const ENDPOINT = 'https://api.open-meteo.com/v1/forecast';
const HOURLY = ['temperature_2m', 'rain', 'showers', 'snowfall', 'snow_depth', 'soil_temperature_0cm', 'soil_moisture_0_to_1cm', 'wind_gusts_10m', 'weather_code'] as const;

export interface TerrainHour {
  time: number;
  temp: number;
  rain: number; // mm/h (deszcz + przelotne)
  snowfall: number; // cm/h
  snowDepth: number; // cm
  soilTemp: number | null;
  soilMoisture: number | null; // m³/m³
  gust: number; // km/h
  code: number;
}
export interface TerrainForecast { lat: number; lon: number; hours: TerrainHour[]; sun: Array<{ rise: number; set: number }> }

type Raw = {
  latitude: number; longitude: number;
  hourly: Record<string, Array<number | null>>;
  daily?: { sunrise: number[]; sunset: number[] };
};
const n = (v: number | null | undefined, d = 0) => (v == null || Number.isNaN(v) ? d : v);

function parse(r: Raw): TerrainForecast {
  const H = r.hourly;
  const col = (k: string) => H[k] ?? [];
  return {
    lat: r.latitude, lon: r.longitude,
    hours: (H.time ?? []).map((t, i) => ({
      time: n(t) * 1000,
      temp: n(col('temperature_2m')[i]),
      rain: n(col('rain')[i]) + n(col('showers')[i]),
      snowfall: n(col('snowfall')[i]),
      snowDepth: n(col('snow_depth')[i]) * 100,
      soilTemp: col('soil_temperature_0cm')[i] ?? null,
      soilMoisture: col('soil_moisture_0_to_1cm')[i] ?? null,
      gust: n(col('wind_gusts_10m')[i]),
      code: n(col('weather_code')[i]),
    })),
    sun: (r.daily?.sunrise ?? []).map((s, i) => ({ rise: s * 1000, set: (r.daily!.sunset[i] ?? 0) * 1000 })),
  };
}

const cache = new Map<string, { at: number; data: TerrainForecast[] }>();

export async function fetchTerrainForecast(points: Array<{ lat: number; lon: number }>, signal?: AbortSignal): Promise<TerrainForecast[]> {
  if (!points.length) return [];
  if (isDemo()) return points.map((p) => demoTerrain(p.lat, p.lon));
  const lat = points.map((p) => p.lat.toFixed(3)).join(',');
  const lon = points.map((p) => p.lon.toFixed(3)).join(',');
  const key = `${lat}|${lon}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 15 * 60_000) return hit.data;
  const params = new URLSearchParams({
    latitude: lat, longitude: lon, hourly: HOURLY.join(','), daily: 'sunrise,sunset',
    past_days: '3', forecast_days: '3', timeformat: 'unixtime', timezone: 'Europe/Warsaw', wind_speed_unit: 'kmh',
  });
  let res: Response;
  try { res = await fetch(`${ENDPOINT}?${params}`, { signal }); }
  catch (e) { if ((e as Error).name === 'AbortError') throw e; throw new Error('Brak połączenia z serwerem prognoz.'); }
  if (res.status === 429) {
    const txt = await res.text().catch(() => '');
    throw new Error(/daily/i.test(txt) ? 'Wyczerpano dzienny limit zapytań do serwera prognoz dla Twojej sieci. Spróbuj później.' : 'Za dużo zapytań do serwera prognoz. Spróbuj za chwilę.');
  }
  if (!res.ok) throw new Error(`Serwer prognoz zwrócił błąd (${res.status}).`);
  const j = (await res.json()) as Raw | Raw[];
  const data = (Array.isArray(j) ? j : [j]).map(parse);
  cache.set(key, { at: Date.now(), data });
  return data;
}

export function nowIndex(hours: TerrainHour[], at = Date.now()): number {
  if (!hours.length) return 0;
  return Math.max(0, Math.min(hours.length - 1, Math.round((at - hours[0].time) / 3_600_000)));
}

/** Dane demonstracyjne (?demo): mokra jesień z przymrozkiem nocą. */
function demoTerrain(lat: number, lon: number): TerrainForecast {
  const start = (Math.floor(Date.now() / 3_600_000) - 72) * 3_600_000;
  const hours: TerrainHour[] = [];
  for (let k = 0; k < 144; k++) {
    const t = start + k * 3_600_000;
    const h = (new Date(t).getUTCHours() + 1) % 24;
    const temp = 3 + 3 * Math.cos(((h - 14) / 24) * 2 * Math.PI) + (lat - 52) * -0.5;
    const rainy = (k > 30 && k < 52) || (k > 96 && k < 104);
    hours.push({
      time: t, temp: Math.round(temp * 10) / 10, rain: rainy ? 1.6 + ((lon * 10) % 1) : 0, snowfall: 0, snowDepth: 0,
      soilTemp: Math.round((temp + 1) * 10) / 10, soilMoisture: rainy ? 0.42 : k < 30 ? 0.27 : 0.36, gust: k > 100 && k < 106 ? 68 : 28,
      code: rainy ? 61 : 3,
    });
  }
  const sun = [0, 1, 2, 3, 4, 5].map((d) => {
    const day = new Date(start + d * 86_400_000); day.setUTCHours(6, 15, 0, 0);
    return { rise: day.getTime(), set: day.getTime() + 8.6 * 3_600_000 };
  });
  return { lat, lon, hours, sun };
}
