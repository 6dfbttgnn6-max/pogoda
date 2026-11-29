import { useEffect, useMemo, useState } from 'react';
import { CloudSun, Map as MapIcon, MapPinned, Moon, Mountain, Route as RouteIcon, Spline, Sun } from 'lucide-react';
import type { ImgwWarning, Place } from './types';
import { MapProvider, MapSlot } from './components/MapCanvas';
import { ConditionsView } from './views/ConditionsView';
import { OffroadRouteView } from './views/OffroadRouteView';
import { OffroadMapView } from './views/OffroadMapView';
import { TracksView } from './views/TracksView';
import { PlacesView } from './views/PlacesView';
import { useUserLocation } from './lib/location';
import { useStored } from './lib/store';
import { fetchWarnings, warningsFor } from './data/imgw';
import { findPowiat, loadPowiaty } from './data/powiaty';
import { isDemo } from './data/demo';
import { isActive, warningKind } from './risk/engine';

type View = 'conditions' | 'route' | 'map' | 'places' | 'tracks';
const TABS: Array<{ id: View; label: string; icon: typeof CloudSun }> = [
  { id: 'conditions', label: 'Warunki', icon: CloudSun },
  { id: 'route', label: 'Trasa', icon: RouteIcon },
  { id: 'map', label: 'Mapa', icon: MapIcon },
  { id: 'places', label: 'Miejsca', icon: MapPinned },
  { id: 'tracks', label: 'Ślady', icon: Spline },
];

function initialView(): View {
  const v = new URLSearchParams(location.search).get('view');
  return (TABS.some((t) => t.id === v) ? v : 'conditions') as View;
}

export default function App() {
  const [view, setView] = useState<View>(initialView);
  const [theme, setTheme] = useStored<'auto' | 'light' | 'dark'>('pd.theme', 'auto');
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  const dark = theme === 'auto' ? systemDark : theme === 'dark';
  const { loc, status, locate, setManual } = useUserLocation();
  const [warnings, setWarnings] = useState<ImgwWarning[]>([]);
  const [teryt, setTeryt] = useState<string | null>(null);
  const [tracksRev, setTracksRev] = useState(0);
  const [navTarget, setNavTarget] = useState<{ place: Place; n: number } | null>(null);
  const [sheet, setSheet] = useState<'min' | 'mid' | 'max'>('mid');

  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const f = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, []);
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'auto') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', theme);
    root.setAttribute('data-dark', dark ? '1' : '0');
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#070b14' : '#f4f6fa');
  }, [theme, dark]);

  // Ostrzeżenia IMGW: odświeżanie co 15 min
  useEffect(() => {
    let alive = true;
    const load = () => fetchWarnings().then((w) => alive && setWarnings(w)).catch(() => {});
    load();
    const t = setInterval(load, 15 * 60 * 1000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  // Powiat (TERYT) bieżącej lokalizacji
  useEffect(() => {
    let alive = true;
    loadPowiaty().then((fc) => alive && setTeryt(findPowiat(fc, [loc.lon, loc.lat])?.properties.t ?? null));
    return () => { alive = false; };
  }, [loc.lat, loc.lon]);

  const locWarnings = useMemo(() => warningsFor(warnings, teryt), [warnings, teryt]);
  const urgent = locWarnings.some((w) => isActive(w, Date.now()) && warningKind(w));

  const go = (v: View) => {
    setView(v);
    setSheet('mid');
    const u = new URL(location.href);
    if (v === 'conditions') u.searchParams.delete('view'); else u.searchParams.set('view', v);
    history.replaceState(null, '', u);
  };

  const cycleTheme = () => setTheme(theme === 'auto' ? (dark ? 'light' : 'dark') : theme === 'dark' ? 'light' : 'dark');

  return (
    <MapProvider dark={dark}>
      <div className="app" data-view={view} data-sheet={sheet}>
        <aside className="panel">
          <header className="panel-head">
            <div className="brand">
              <div className="brand-mark"><Mountain size={18} /></div>
              <div>Pogoda Offroad{isDemo() ? <small style={{ color: '#a78bfa', fontWeight: 700 }}>Tryb demonstracyjny</small> : <small>Las, pola, drogi terenowe</small>}</div>
            </div>
            <div className="head-actions">
              <button className="icon-btn" onClick={cycleTheme} aria-label={dark ? 'Motyw jasny' : 'Motyw ciemny'} title={dark ? 'Motyw jasny' : 'Motyw ciemny'}>
                {dark ? <Sun size={17} /> : <Moon size={17} />}
              </button>
            </div>
          </header>
          <nav className="tabs" role="tablist">
            {TABS.map((t) => (
              <button key={t.id} className="tab" role="tab" aria-selected={view === t.id} onClick={() => go(t.id)}>
                <t.icon size={15} /> {t.label}
                {t.id === 'conditions' && urgent && <span className="dot" aria-label="Aktywne ostrzeżenie" />}
              </button>
            ))}
          </nav>
          <div className="panel-body">
            <button className="sheet-handle" aria-label={sheet === 'max' ? 'Zwiń panel' : 'Rozwiń panel'}
              onClick={() => setSheet(sheet === 'mid' ? 'max' : sheet === 'max' ? 'min' : 'mid')} />
            <div hidden={view !== 'conditions'}>
              <ConditionsView loc={loc} locStatus={status} onLocate={locate} onPick={setManual} warnings={locWarnings} active={view === 'conditions'} />
            </div>
            <div hidden={view !== 'route'}>
              <OffroadRouteView loc={loc} onLocate={locate} active={view === 'route'} onSaved={() => setTracksRev((r) => r + 1)} navTarget={navTarget} />
            </div>
            <div hidden={view !== 'map'}>
              <OffroadMapView active={view === 'map'} loc={loc} />
            </div>
            <div hidden={view !== 'places'}>
              <PlacesView loc={loc} active={view === 'places'} onNavigate={(place) => { setNavTarget((t) => ({ place, n: (t?.n ?? 0) + 1 })); go('route'); }} />
            </div>
            <div hidden={view !== 'tracks'}>
              <TracksView active={view === 'tracks'} refreshKey={tracksRev} />
            </div>
            <footer className="xs" style={{ marginTop: 24, textAlign: 'center', lineHeight: 1.6 }}>
              Prognoza: Open-Meteo.com (CC BY 4.0) · Ostrzeżenia: IMGW-PIB<br />
              Mapa i drogi: © OpenStreetMap (ODbL), OpenFreeMap<br />
              Przejezdność i status prawny dróg są oceniane automatycznie i nie zastępują znaków ani rozsądku w terenie.
            </footer>
          </div>
        </aside>
        <main className="map-wrap" id="map-overlay"><MapSlot /></main>
      </div>
      {isDemo() && <div className="demo-bar">DANE DEMONSTRACYJNE</div>}
      <nav className="tabbar" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={view === t.id} onClick={() => go(t.id)}>
            <t.icon size={21} />{t.label}
            {t.id === 'conditions' && urgent && <span className="dot" />}
          </button>
        ))}
      </nav>
    </MapProvider>
  );
}
