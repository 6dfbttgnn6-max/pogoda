import { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import { Flag, Info, Loader2, Mountain, Navigation, Pickaxe, RefreshCw } from 'lucide-react';
import type { Place } from '../types';
import type { UserLocation } from '../lib/location';
import { findPlaces, KIND_LABEL, KIND_NOTE, type OffroadPlace, type PlaceKind } from '../offroad/places';
import { useMap, useMapEffect, fitPadding } from '../components/MapCanvas';
import { useStored } from '../lib/store';

const KIND_ICON: Record<PlaceKind, typeof Flag> = { track: Flag, quarry: Pickaxe, peak: Mountain };
const KIND_COLOR: Record<PlaceKind, string> = { track: '#16a34a', quarry: '#d97706', peak: '#6366f1' };
const STATUS_TEXT = { legal: 'Do jazdy', permission: 'Wymaga zgody', check: 'Sprawdź dojazd' } as const;

interface Props { loc: UserLocation; active: boolean; onNavigate: (p: Place) => void }

export function PlacesView({ loc, active, onNavigate }: Props) {
  const [radius, setRadius] = useStored<number>('pd.places.radius', 20);
  const [filter, setFilter] = useStored<PlaceKind | 'all'>('pd.places.filter', 'all');
  const [places, setPlaces] = useState<OffroadPlace[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rev, setRev] = useState(0);
  const [wanted, setWanted] = useState(false);
  const { map } = useMap();

  useEffect(() => { if (active) setWanted(true); }, [active]);
  useEffect(() => {
    if (!wanted) return;
    if (loc.source === 'default') return; // czekamy na prawdziwą lokalizację
    const ac = new AbortController();
    setBusy(true); setError(null);
    findPlaces(loc.lat, loc.lon, radius, ac.signal)
      .then((p) => { if (!ac.signal.aborted) setPlaces(p); })
      .catch((e: Error) => { if (e.name !== 'AbortError') setError(e.message || 'Nie udało się wyszukać miejsc.'); })
      .finally(() => { if (!ac.signal.aborted) setBusy(false); });
    return () => ac.abort();
  }, [wanted, loc.lat, loc.lon, loc.source, radius, rev]);

  const shown = useMemo(() => (places ?? []).filter((p) => filter === 'all' || p.kind === filter).slice(0, 120), [places, filter]);
  const counts = useMemo(() => {
    const c = { track: 0, quarry: 0, peak: 0 };
    for (const p of places ?? []) c[p.kind]++;
    return c;
  }, [places]);

  const markers = useRef<maplibregl.Marker[]>([]);
  useMapEffect((m) => {
    if (!active) return;
    for (const p of shown) {
      const el = document.createElement('button');
      el.className = 'place-pin';
      el.style.background = KIND_COLOR[p.kind];
      el.setAttribute('aria-label', p.name);
      el.textContent = p.kind === 'track' ? '🏁' : p.kind === 'quarry' ? '⛏' : '▲';
      const div = document.createElement('div');
      const t = document.createElement('div'); t.style.fontWeight = '700'; t.textContent = p.name;
      const s = document.createElement('div'); s.className = 'xs'; s.textContent = `${KIND_LABEL[p.kind]} · ${p.distanceKm.toFixed(1).replace('.', ',')} km${p.ele ? ` · ${p.ele} m n.p.m.` : ''}`;
      const n = document.createElement('div'); n.className = 'small'; n.style.marginTop = '4px'; n.style.color = 'var(--text-2)'; n.textContent = KIND_NOTE[p.kind].text;
      const btn = document.createElement('button'); btn.className = 'btn sm primary'; btn.style.marginTop = '8px'; btn.textContent = 'Prowadź tutaj';
      btn.onclick = () => onNavigate({ name: p.name, label: KIND_LABEL[p.kind], lat: p.lat, lon: p.lon });
      div.append(t, s, n, btn);
      markers.current.push(new maplibregl.Marker({ element: el }).setLngLat([p.lon, p.lat]).setPopup(new maplibregl.Popup({ offset: 14, maxWidth: '260px' }).setDOMContent(div)).addTo(m));
    }
    return () => { markers.current.forEach((x) => x.remove()); markers.current = []; };
  }, [active, shown]);

  useEffect(() => {
    if (!map || !active || !places) return;
    const b = new maplibregl.LngLatBounds([loc.lon, loc.lat], [loc.lon, loc.lat]);
    shown.slice(0, 40).forEach((p) => b.extend([p.lon, p.lat]));
    map.fitBounds(b, { padding: fitPadding(70), duration: 800, maxZoom: 13 });
  }, [map, active, places, filter]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="stack">
      <div className="section-title" style={{ marginTop: 0 }}><span>Miejsca w promieniu {radius} km</span></div>
      <div className="seg seg-block" role="group" aria-label="Promień">
        {[10, 20, 30].map((r) => <button key={r} aria-pressed={radius === r} onClick={() => setRadius(r)}>{r} km</button>)}
      </div>
      <div className="chips">
        <button className="chip" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>Wszystkie ({(places ?? []).length})</button>
        {(['track', 'quarry', 'peak'] as PlaceKind[]).map((k) => (
          <button key={k} className="chip" aria-pressed={filter === k} onClick={() => setFilter(k)}>{k === 'track' ? 'Tory' : k === 'quarry' ? 'Żwirownie' : 'Wzniesienia'} ({counts[k]})</button>
        ))}
      </div>

      {loc.source === 'default' && <div className="note"><Navigation size={16} /> Zezwól na lokalizację albo wybierz miejsce w zakładce „Warunki”, żeby wyszukać miejsca w okolicy.</div>}
      {busy && <div className="note"><Loader2 size={16} className="spin" /> Szukam torów, żwirowni i wzniesień w okolicy…</div>}
      {error && <><div className="note error"><Info size={16} /> {error}</div><button className="btn" onClick={() => setRev((r) => r + 1)}><RefreshCw size={16} /> Spróbuj ponownie</button></>}

      {places && !busy && shown.length === 0 && <div className="empty"><div className="ico"><Mountain size={26} /></div><h3>Nic nie znaleziono</h3><p className="small">Zwiększ promień albo wybierz inną kategorię.</p></div>}

      {shown.map((p) => {
        const I = KIND_ICON[p.kind];
        const note = KIND_NOTE[p.kind];
        return (
          <article key={p.id} className="card place">
            <div className="row" style={{ alignItems: 'flex-start' }}>
              <div className="hazard-ico" style={{ background: `${KIND_COLOR[p.kind]}22`, color: KIND_COLOR[p.kind] }}><I size={18} /></div>
              <div className="grow">
                <b className="ellipsis">{p.name}</b>
                <div className="xs">{KIND_LABEL[p.kind]} · {p.distanceKm.toFixed(1).replace('.', ',')} km{p.ele ? ` · ${p.ele} m n.p.m.` : ''}{p.areaHa ? ` · ok. ${Math.round(p.areaHa)} ha` : ''}{p.detail ? ` · ${p.detail}` : ''}</div>
              </div>
              <span className={`badge st-${note.status}`}>{STATUS_TEXT[note.status]}</span>
            </div>
            <p className="small muted" style={{ margin: '8px 0 0' }}>{note.text}</p>
            <div className="row" style={{ gap: 6, marginTop: 8 }}>
              <button className="btn sm primary" onClick={() => onNavigate({ name: p.name, label: KIND_LABEL[p.kind], lat: p.lat, lon: p.lon })}><Navigation size={14} /> Prowadź tutaj</button>
              <button className="btn sm" onClick={() => map?.flyTo({ center: [p.lon, p.lat], zoom: 15 })}>Pokaż na mapie</button>
            </div>
          </article>
        );
      })}

      <div className="note"><Info size={16} /><div>Lista pochodzi z OpenStreetMap: tory tylko te z nazwą, żwirownie i wzniesienia wszystkie zmapowane. Obecność miejsca na liście <b>nie oznacza zgody na wjazd</b>. Przed przyjazdem sprawdź, czy teren jest dostępny.</div></div>
    </div>
  );
}
