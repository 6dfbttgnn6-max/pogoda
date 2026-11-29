import { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import { CloudRain, Crosshair, Droplets, Info, Loader2, MapPin, Navigation, RefreshCw, Snowflake, Sunset, Thermometer, Wind } from 'lucide-react';
import type { ImgwWarning } from '../types';
import type { UserLocation } from '../lib/location';
import { useAsync } from '../lib/store';
import { fetchTerrainForecast, nowIndex } from '../offroad/forecast';
import { assessTerrain, PASS_LABEL, type Pass } from '../offroad/trafficability';
import { offroadPrep } from '../offroad/prep';
import { PassBadge, VehiclePicker, useVehicle } from '../offroad/ui';
import { PlaceSearch } from '../components/PlaceSearch';
import { AdviceCard } from '../components/AdviceCard';
import { WarningCard } from '../components/WarningCard';
import { useMapEffect } from '../components/MapCanvas';
import { dayKey, dayLabel, formatTime, formatWeekday, formatWhen, relativeDay } from '../lib/time';
import { isActive, warningKind } from '../risk/engine';

interface Props {
  loc: UserLocation;
  locStatus: string;
  onLocate: () => void;
  onPick: (p: { name: string; label: string; lat: number; lon: number }) => void;
  warnings: ImgwWarning[];
  active: boolean;
}

const PASS_ICON = ['✓', '!', '!!', '✕'];

export function ConditionsView({ loc, locStatus, onLocate, onPick, warnings, active }: Props) {
  const [vehicle, setVehicle] = useVehicle();
  const waiting = loc.source === 'default' && locStatus === 'locating';
  const fc = useAsync((s) => (waiting ? new Promise<never>(() => {}) : fetchTerrainForecast([{ lat: loc.lat, lon: loc.lon }], s).then((r) => r[0])), [loc.lat, loc.lon, waiting]);
  const [sel, setSel] = useState<number | null>(null);
  useEffect(() => setSel(null), [loc.lat, loc.lon]);

  const view = useMemo(() => {
    if (!fc.data) return null;
    const h = fc.data.hours;
    const now = nowIndex(h);
    const states = h.map((_, i) => (i >= now - 1 ? assessTerrain(h, i, vehicle) : null));
    return { h, now, states, sun: fc.data.sun };
  }, [fc.data, vehicle]);

  const marker = useRef<maplibregl.Marker | null>(null);
  useMapEffect((map) => {
    const el = document.createElement('div');
    el.className = 'loc-dot';
    marker.current = new maplibregl.Marker({ element: el }).setLngLat([loc.lon, loc.lat]).addTo(map);
    if (active) map.flyTo({ center: [loc.lon, loc.lat], zoom: 12, duration: 900 });
    return () => { marker.current?.remove(); };
  }, [loc.lat, loc.lon, active]);

  const search = (
    <PlaceSearch value={loc.source === 'default' ? null : loc} onChange={(p) => p && onPick(p)} placeholder="Szukaj miejscowości lub lasu"
      icon={<MapPin size={18} />} extra={[{ label: 'Użyj mojej lokalizacji', icon: <Crosshair size={16} />, onPick: onLocate }]} />
  );

  if (fc.error) return (
    <div className="stack">{search}
      <div className="note error"><Info size={16} /><div><b>Nie udało się pobrać prognozy.</b><br />{fc.error}</div></div>
      <button className="btn" onClick={fc.reload}><RefreshCw size={16} /> Spróbuj ponownie</button>
    </div>
  );
  if (!view) return (
    <div className="stack">{search}
      {locStatus === 'locating' && <div className="note"><Loader2 size={16} className="spin" /> Ustalam lokalizację…</div>}
      <div className="skeleton" style={{ height: 210 }} /><div className="skeleton" style={{ height: 120 }} />
    </div>
  );

  const { h, now, states, sun } = view;
  const i = sel ?? now;
  const st = states[i]!;
  const todaySun = sun.find((s) => dayKey(s.set) === dayKey(Date.now()));
  let minTemp = Infinity;
  for (let k = now; k < Math.min(h.length, now + 12); k++) minTemp = Math.min(minTemp, h[k].temp);
  const advice = offroadPrep({ terrain: st, vehicle, sunset: sel == null ? todaySun?.set : null, minTemp });

  // zmiana w ciągu 24 h
  let change = '';
  for (let k = now + 1; k < Math.min(h.length, now + 25); k++) {
    const s = states[k]!;
    if (s.level !== st.level) { change = `${s.level > st.level ? 'Pogorszenie' : 'Poprawa'} ${relativeDay(h[k].time)} ok. ${formatTime(h[k].time)}: ${PASS_LABEL[s.level].toLowerCase()}.`; break; }
  }

  const days = new Map<string, { label: string; levels: Pass[]; key: string }>();
  for (let k = now; k < h.length; k++) {
    const key = dayKey(h[k].time);
    if (!days.has(key)) days.set(key, { key, label: dayLabel(h[k].time), levels: [] });
    days.get(key)!.levels.push(states[k]!.level);
  }
  const relevant = warnings.filter((w) => w.to > Date.now() && warningKind(w));

  return (
    <div className="stack">
      {search}
      {locStatus === 'denied' && <div className="note"><Navigation size={16} /> Brak zgody na lokalizację. Wyszukaj miejsce ręcznie.</div>}
      <VehiclePicker value={vehicle} onChange={setVehicle} />

      <section className={`card hero ps-${st.level}`} aria-live="polite">
        <div className="hero-band band" />
        <div className="hero-top">
          <div className="hero-icon tint" style={{ fontWeight: 800, fontSize: 20 }}>{PASS_ICON[st.level]}</div>
          <div className="grow">
            <div className="hero-loc"><MapPin size={13} /> {loc.name}{loc.label ? ` · ${loc.label}` : ''}</div>
            <h2>{sel == null ? `Drogi gruntowe: ${PASS_LABEL[st.level].toLowerCase()}` : `${PASS_LABEL[st.level]} · ${formatWhen(h[i].time)}`}</h2>
            <p>{st.reasons[0]}{sel == null && change ? ` ${change}` : ''}</p>
          </div>
        </div>
        <div className="metrics m4">
          <div className="metric"><div className="k"><CloudRain size={12} /> Opad 48 h</div><div className="v">{st.rain48.toFixed(st.rain48 < 10 ? 1 : 0).replace('.', ',')}<small>mm</small></div></div>
          <div className="metric"><div className="k"><Droplets size={12} /> Gleba</div><div className="v sm">{st.moisture == null ? '—' : st.moisture >= 0.4 ? 'b. mokra' : st.moisture >= 0.32 ? 'mokra' : st.moisture >= 0.22 ? 'wilgotna' : 'sucha'}</div></div>
          <div className="metric"><div className="k"><Thermometer size={12} /> Grunt</div><div className="v" style={{ color: st.frozen ? 'var(--ice)' : undefined }}>{st.soilTemp == null ? '—' : `${Math.round(st.soilTemp)}°`}</div></div>
          <div className="metric"><div className="k">{st.snowCm >= 1 ? <Snowflake size={12} /> : <Wind size={12} />} {st.snowCm >= 1 ? 'Śnieg' : 'Porywy'}</div><div className="v">{st.snowCm >= 1 ? Math.round(st.snowCm) : Math.round(st.gust)}<small>{st.snowCm >= 1 ? 'cm' : 'km/h'}</small></div></div>
        </div>
      </section>

      {st.reasons.length > 1 && <div className="card small">{st.reasons.slice(1).map((r) => <p key={r} style={{ margin: '0 0 6px' }}>{r}</p>)}</div>}

      <div className="section-title"><span>Przejezdność: najbliższe 48 h</span>{sel != null && <button className="btn ghost sm" onClick={() => setSel(null)}>Teraz</button>}</div>
      <div className="card" style={{ padding: '8px 6px' }}>
        <div className="timeline">
          {h.slice(now, now + 48).map((x, k) => {
            const idx = now + k; const s = states[idx]!;
            const newDay = k > 0 && dayKey(x.time) !== dayKey(h[idx - 1].time);
            return (
              <span key={idx} style={{ display: 'contents' }}>
                {newDay && <div className="day-sep" />}
                <button className={`hour ps-${s.level}`} aria-pressed={idx === i} onClick={() => setSel(idx === now ? null : idx)} title={`${formatWhen(x.time)}: ${PASS_LABEL[s.level]}`}>
                  <span className="t" style={newDay ? { color: 'var(--accent)' } : undefined}>{k === 0 ? 'Teraz' : newDay ? formatWeekday(x.time).replace('.', '') : formatTime(x.time).slice(0, 2)}</span>
                  <span className="bar" />
                  <span className="temp">{Math.round(x.temp)}°</span>
                  <span className="ts" style={{ color: 'var(--text-3)' }}>{x.rain >= 0.1 ? x.rain.toFixed(1).replace('.', ',') : x.snowfall >= 0.1 ? `${x.snowfall.toFixed(1).replace('.', ',')}❄` : '·'}</span>
                </button>
              </span>
            );
          })}
        </div>
        <div className="row xs" style={{ padding: '4px 10px 2px', gap: 14 }}><span>Górna: temperatura</span><span>Dolna: opad mm/h</span></div>
      </div>

      <div className="days">
        {[...days.values()].filter((d) => d.levels.length >= 6).slice(0, 3).map((d) => (
          <div className="day" key={d.key}>
            <span className="name">{d.label}</span>
            <div className="risk-strip">{d.levels.map((l, k) => <i key={k} className={`ps-${l}`} />)}</div>
            <PassBadge level={Math.max(...d.levels) as Pass} short />
          </div>
        ))}
      </div>

      {todaySun && <div className="note"><Sunset size={16} /> Dziś wschód {formatTime(todaySun.rise)}, zachód {formatTime(todaySun.set)}. Wracaj z terenu przed zmrokiem.</div>}

      <div className="section-title"><span>Jak się przygotować</span></div>
      <AdviceCard items={advice} />

      <div className="section-title"><span>Ostrzeżenia IMGW</span></div>
      {relevant.length === 0 ? <div className="note"><Info size={16} /> Brak aktywnych ostrzeżeń IMGW w tym powiecie.</div>
        : relevant.map((w) => <WarningCard key={w.id} w={w} activeNow={isActive(w, Date.now())} />)}

      <div className="note"><Info size={16} /><div>Przejezdność to <b>szacunek</b> na podstawie opadów, wilgotności i temperatury gleby oraz pokrywy śnieżnej z modeli pogodowych. Stan konkretnej drogi zależy też od podłoża (piasek, glina) i ruchu ciężkiego sprzętu.</div></div>
    </div>
  );
}
