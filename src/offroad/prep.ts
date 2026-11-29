import type { TerrainState } from './trafficability';
import type { Vehicle } from './legal';
import { formatTime } from '../lib/time';

/**
 * Przygotowanie do jazdy terenowej. Treści autorskie. Odwołania do przepisów są ogólne
 * (ustawa o lasach, ustawa o ochronie przyrody, rejestracja na drogach publicznych)
 * i nie stanowią porady prawnej.
 */
export type AdviceIcon = 'chains' | 'tyre' | 'washer' | 'scraper' | 'ice' | 'fog' | 'wind' | 'kit' | 'clock' | 'lights' | 'fuel' | 'rain';
export interface Advice {
  id: string;
  priority: number;
  level: 0 | 1 | 2 | 3;
  icon: AdviceIcon;
  title: string;
  text: string;
  law?: string;
}

export interface PrepInput {
  terrain: TerrainState;
  vehicle: Vehicle;
  /** dane trasy, jeśli jest wyznaczona */
  route?: { forbiddenMeters: number; roadMeters: number; seconds: number; startAt: number };
  sunset?: number | null;
  minTemp?: number;
}

export function offroadPrep(p: PrepInput): Advice[] {
  const out: Advice[] = [];
  const t = p.terrain;
  const two = p.vehicle === 'enduro';

  if (p.route && p.route.forbiddenMeters > 50) {
    out.push({
      id: 'forbidden', priority: 100, level: 3, icon: 'ice',
      title: `Na trasie ${(p.route.forbiddenMeters / 1000).toFixed(1).replace('.', ',')} km odcinków z zakazem`,
      text: 'Czerwone odcinki prowadzą przez las bez potwierdzonego dopuszczenia ruchu, obszar chroniony albo ścieżkę pieszą lub rowerową. Nie znaleźliśmy legalnego objazdu. Wjeżdżaj tylko tam, gdzie znak przy wjeździe dopuszcza ruch, a w razie wątpliwości zapytaj w nadleśnictwie.',
      law: 'W lesie pojazdem silnikowym wolno jechać tylko drogami publicznymi, a drogami leśnymi tylko oznakowanymi jako dopuszczone do ruchu. W parkach narodowych i rezerwatach obowiązuje zakaz ruchu poza drogami publicznymi i wyznaczonymi.',
    });
  }

  if (t.level === 3) {
    out.push({
      id: 'impassable', priority: 95, level: 3, icon: 'rain',
      title: 'Drogi gruntowe prawdopodobnie nieprzejezdne',
      text: t.thaw
        ? 'Trwają roztopy: wierzchnia warstwa jest rozmokła, a woda nie wsiąka w zmarznięty grunt. Łatwo się zakopać i zniszczyć drogę. Rozważ przełożenie wyjazdu.'
        : 'Po intensywnych opadach drogi polne zamieniają się w głębokie błoto. Rozjeżdżanie ich niszczy nawierzchnię i może narazić Cię na koszty od właściciela. Rozważ przełożenie wyjazdu.',
    });
  }

  if (t.level >= 2) {
    out.push({
      id: 'recovery', priority: 85, level: t.level, icon: 'kit',
      title: 'Zabierz zestaw do wyciągania',
      text: p.vehicle === 'offroad4x4'
        ? 'Lina lub taśma kinetyczna, szekle, łopata i trapy. Nie jedź samotnie: druga załoga to najpewniejszy sposób na wyciągnięcie.'
        : 'Pas lub linkę holowniczą, małą łopatkę i rękawice. Jedź w grupie co najmniej dwóch pojazdów.',
    });
    out.push({
      id: 'tyres-mud', priority: 75, level: t.level, icon: 'tyre',
      title: 'Opony do błota',
      text: two
        ? 'Opona terenowa z wysokim, rzadkim bieżnikiem samooczyszcza się w błocie. Ciśnienie dobierz do warunków zgodnie z zaleceniami producenta.'
        : 'Bieżnik typu MT lub AT. Ciśnienie dobierz do terenu zgodnie z zaleceniami producenta. Na rozmokłych łąkach unikaj zatrzymywania się w miejscu.',
    });
  } else if (t.level === 1) {
    out.push({
      id: 'mud-light', priority: 60, level: 1, icon: 'rain',
      title: 'Miejscami błoto i kałuże',
      text: 'Przejeżdżaj kałuże powoli i środkiem kolein, bo głębokości nie widać. Po zjeździe na asfalt oczyść koła, żeby nie nanosić błota na jezdnię.',
    });
  }

  if (t.frozen) {
    out.push({
      id: 'frozen', priority: 70, level: 1, icon: 'ice',
      title: 'Zmarznięty grunt: ślisko na kałużach i koleinach',
      text: 'Zamarznięte kałuże i koleiny są śliskie jak lód. Hamuj delikatnie i unikaj gwałtownych skrętów na zjazdach.',
    });
  }

  if (t.snowCm >= 5) {
    out.push({
      id: 'snow', priority: 72, level: t.snowCm >= 25 ? 2 : 1, icon: 'chains',
      title: `Śnieg ok. ${Math.round(t.snowCm)} cm`,
      text: p.vehicle === 'offroad4x4'
        ? 'Zabierz łańcuchy i łopatę. Pod śniegiem nie widać rowów ani kolein, więc jedź po śladach innych pojazdów.'
        : 'Pod śniegiem nie widać przeszkód ani rowów. Jedź wolno i przygotuj się na pchanie na podjazdach.',
      law: 'Na drogach publicznych łańcuchy wolno zakładać tylko na nawierzchni pokrytej śniegiem lub lodem.',
    });
  }

  if (t.gust >= 60 || t.storm) {
    out.push({
      id: 'wind-forest', priority: 90, level: t.gust >= 75 || t.storm ? 3 : 2, icon: 'wind',
      title: t.storm ? 'Burza: unikaj lasu i otwartego terenu' : 'Silny wiatr: nie wjeżdżaj do lasu',
      text: t.storm
        ? 'W czasie burzy w lesie grożą łamiące się konary, a na otwartym terenie wyładowania. Przeczekaj burzę w pojeździe z dala od drzew.'
        : `Porywy do ok. ${Math.round(t.gust)} km/h. W lesie łamią się gałęzie i przewracają drzewa, a drogi mogą być zatarasowane.`,
    });
  }

  if (p.sunset) {
    const end = p.route ? p.route.startAt + p.route.seconds * 1000 : Date.now() + 3 * 3_600_000;
    if (end > p.sunset - 30 * 60_000) {
      out.push({
        id: 'dark', priority: 65, level: 1, icon: 'lights',
        title: `Zachód słońca o ${formatTime(p.sunset)}`,
        text: p.route ? 'Trasa kończy się po zmroku albo tuż przed nim. W terenie po ciemku trudno ocenić przeszkody. Zabierz czołówkę i dodatkowe oświetlenie.' : 'Zaplanuj powrót przed zmrokiem. W terenie po ciemku łatwo przeoczyć rów lub przeszkodę.',
      });
    }
  }

  if ((p.minTemp ?? 10) <= 0) {
    out.push({
      id: 'cold', priority: 55, level: 1, icon: 'fuel',
      title: two || p.vehicle === 'quad' ? 'Zimno: ubierz się warstwowo' : 'Mróz: sprawdź akumulator i paliwo',
      text: two || p.vehicle === 'quad'
        ? `Temperatura spada do ok. ${Math.round(p.minTemp!)}°C, a wiatr podczas jazdy mocno wychładza. Rękawice z ochroną przed wiatrem, kominiarka pod kask, odzież przeciwdeszczowa.`
        : `Temperatura spada do ok. ${Math.round(p.minTemp!)}°C. Zatankuj do pełna i miej ciepłe ubranie na wypadek zakopania.`,
    });
  }

  if (p.route && p.route.roadMeters > 200 && p.vehicle !== 'offroad4x4') {
    out.push({
      id: 'registration', priority: 50, level: 0, icon: 'kit',
      title: 'Odcinki po drogach publicznych',
      text: 'Trasa prowadzi też drogami publicznymi. Sprawdź, czy masz przy sobie dokumenty pojazdu i uprawnienia.',
      law: 'Na drogach publicznych pojazd musi być zarejestrowany i mieć ważne OC, a kierujący odpowiednie uprawnienia.',
    });
  }

  out.push({
    id: 'gear', priority: 30, level: 0, icon: 'kit',
    title: two || p.vehicle === 'quad' ? 'Kask i odzież ochronna' : 'Apteczka i komplet ratunkowy',
    text: two || p.vehicle === 'quad'
      ? 'Kask, gogle, buty za kostkę i ochraniacze. Apteczka, naładowany telefon i powerbank.'
      : 'Apteczka, gaśnica, kamizelka, naładowany telefon i powerbank, woda.',
  });
  out.push({
    id: 'inform', priority: 25, level: 0, icon: 'clock',
    title: 'Powiedz komuś, dokąd jedziesz',
    text: 'W lesie i na polach zasięg bywa słaby. Zostaw komuś trasę i godzinę powrotu. Mapa obejrzanego obszaru zapisuje się w aplikacji do pracy bez sieci.',
  });
  out.push({
    id: 'respect', priority: 20, level: 0, icon: 'lights',
    title: 'Szanuj teren i ludzi',
    text: 'Nie wjeżdżaj na uprawy i łąki, zwalniaj przy pieszych, rowerzystach i zwierzętach. Drogi polne często należą do rolników.',
  });

  return out.sort((a, b) => b.priority - a.priority);
}
