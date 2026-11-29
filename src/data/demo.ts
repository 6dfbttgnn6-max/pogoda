import type { ImgwWarning } from '../types';

/**
 * Tryb demonstracyjny (?demo w adresie). Generuje syntetyczną, ale fizycznie spójną
 * pogodę zimową, żeby pokazać interfejs bez dostępu do API. Interfejs zawsze
 * oznacza ten tryb wyraźnym paskiem "Dane demonstracyjne".
 */
export function isDemo(): boolean {
  try {
    return new URLSearchParams(location.search).has('demo');
  } catch {
    return false;
  }
}

export function demoWarnings(): ImgwWarning[] {
  const now = Date.now();
  return [
    {
      id: 'demo-1',
      event: 'Oblodzenie',
      level: 1,
      probability: 80,
      from: now - 2 * 3_600_000,
      to: now + 12 * 3_600_000,
      published: now - 6 * 3_600_000,
      text: 'Prognozuje się zamarzanie mokrej nawierzchni dróg i chodników po opadach deszczu i mokrego śniegu, powodujące ich oblodzenie. Temperatura minimalna około -4°C, przy gruncie około -7°C.',
      office: 'Centralne Biuro Prognoz Meteorologicznych w Warszawie',
      teryt: ['1465', '1412', '1421', '1432', '1434', '1417', '1418', '1419', '1404'],
    },
    {
      id: 'demo-2',
      event: 'Intensywne opady śniegu',
      level: 2,
      probability: 70,
      from: now + 3 * 3_600_000,
      to: now + 20 * 3_600_000,
      published: now - 3 * 3_600_000,
      text: 'Prognozuje się opady śniegu powodujące przyrost pokrywy śnieżnej od 15 cm do 20 cm.',
      office: 'Biuro Prognoz Meteorologicznych w Krakowie',
      teryt: ['1261', '1206', '1207', '1210', '1211', '1217', '1218', '1219', '1262'],
    },
  ];
}
