import { useEffect, useMemo, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import { ArrowDownUp, Ban, Check, Crosshair, Download, Flag, Info, Loader2, MapPinPlus, Plus, Route as RouteIcon, Save, ShieldCheck, X } from 'lucide-react';
import type { LngLat, Place } from '../types';
import type { UserLocation } from '../lib/location';
import { planOffroadRoute, RouteError, type OffroadRoute } from '../offroad/router';
import { fetchTerrainForecast, nowIndex, type TerrainForecast } from '../offroad/forecast';
import { assessTerrain, forSurface, PASS_LABEL, type Pass, type TerrainState } from '../offroad/trafficability';
import { offroadPrep } from '../offroad/prep';
import { VEHICLE_LABEL, isAsphalt } from '../offroad/legal';
import { ASPHALT_COLOR, CLASS_LABEL, DIRT_COLOR, FORBIDDEN_COLOR, UNKNOWN_COLOR, PassBadge, SURFACE_LABEL, VehiclePicker, km, lineColor, lineKind, useVehicle } from '../offroad/ui';
import { computeStats, saveTrack, toGpx, type Track } from '../offroad/tracks';
import { PlaceSearch } from '../components/PlaceSearch';
import { reverseGeocode } from '../data/geocode';
import { AdviceCard } from '../components/AdviceCard';
import { firstSymbolLayer, fitPadding, removeLayers, useMap, useMapEffect } from '../components/MapCanvas';
import { formatDuration, formatTime } from '../lib/time';
import { useStored } from '../lib/store';

interface Props { loc: UserLocation; onLocate: () => void; active: boolean; onSaved: () => void; navTarget: { place: Place; n: number } | null }

const myPlace = (loc: UserLocation): Place => ({ name: 'Moja lokalizacja', label: loc.name, lat: loc.lat, lon: loc.lon });

interface Result {
  route: OffroadRoute;
  usedForbidden: boolean;
  /** stan terenu przypisany do każdego odcinka */
  legPass: Pass[];
  worst: TerrainState;
  minTemp: number;
  sunset: number | null;
  startAt: number;
  from: Place; to: Place;
}

export function OffroadRouteView({ loc, onLocate, active, onSaved, navTarget }: Props) {
  const [from, setFrom] = useStored<Place | null>('pd.off.from', null);
  const [to, setTo] = useStored<Place | null>('pd.off.to', null);
  const [via, setVia] = useStored<Place[]>('pd.off.via', []);
  const [picking, setPicking] = useState(false);
  const [vehicle, setVehicle] = useVehicle();
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [res, setRes] = useState<Result | null>(null);
  const [saved, setSaved] = useState(false);
  const { dark, map } = useMap();
  const start = from ?? myPlace(loc);

  useEffect(() => { setRes(null); setError(null); setSaved(false); }, [start.lat, start.lon, to?.lat, to?.lon, vehicle, via]);

  // „Prowadź tutaj” z zakładki Miejsca: ustaw cel i od razu wyznacz trasę
  const [pending, setPending] = useState(false);
  useEffect(() => { if (navTarget) { setFrom(null); setVia([]); setTo(navTarget.place); setPending(true); } }, [navTarget]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (pending && to && navTarget && to.lat === navTarget.place.lat && to.lon === navTarget.place.lon) { setPending(false); plan(); } }); // eslint-disable-line react-hooks/exhaustive-deps

  const plan = async () => {
    if (!to) return;
    const ac = new AbortController();
    setBusy({ done: 0, total: 1 }); setError(null); setRes(null); setSaved(false);
    try {
      const pts: LngLat[] = [[start.lon, start.lat], ...via.map((v): LngLat => [v.lon, v.lat]), [to.lon, to.lat]];
      const { route, usedForbidden } = await planOffroadRoute(pts, vehicle, { onProgress: (done, total) => setBusy({ done, total }), signal: ac.signal });
      // prognoza w kilku punktach trasy
      const samples = samplePoints(route, Math.min(6, Math.max(2, Math.ceil(route.meters / 6000))));
      let fcs: TerrainForecast[] = [];
      try { fcs = await fetchTerrainForecast(samples.map((p) => ({ lat: p.at[1], lon: p.at[0] }))); } catch { /* bez prognozy pokażemy tylko zakazy */ }
      const startAt = Date.now();
      const states = fcs.map((f, k) => assessTerrain(f.hours, nowIndex(f.hours, startAt + samples[k].sec * 1000), vehicle));
      const legPass: Pass[] = [];
      let acc = 0;
      for (const l of route.legs) {
        const mid = acc + l.meters / 2; acc += l.meters;
        let k = 0;
        for (let j = 0; j < samples.length; j++) if (Math.abs(samples[j].m - mid) < Math.abs(samples[k].m - mid)) k = j;
        const st = states[k];
        legPass.push(st ? forSurface(st, l.seg.surface === 'paved' || ['minor', 'tertiary', 'secondary', 'primary'].includes(l.seg.cls), vehicle) : 0);
      }
      const worst = states.reduce<TerrainState | null>((w, s) => (!w || s.level > w.level || (s.level === w.level && s.rain48 > w.rain48) ? s : w), null);
      const minTemp = Math.min(...fcs.map((f) => { const i = nowIndex(f.hours, startAt); return Math.min(...f.hours.slice(i, i + 8).map((x) => x.temp)); }), 99);
      const sunset = fcs[0]?.sun.find((s) => s.set > startAt)?.set ?? null;
      setRes({ route, usedForbidden, legPass, worst: worst ?? emptyState(), minTemp, sunset, startAt, from: start, to });
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError(e instanceof RouteError ? e.message : (e as Error).message || 'Nie udało się wyznaczyć trasy.');
    } finally { setBusy(null); }
  };

  // mapa
  useMapEffect((m) => {
    if (!active || !res) return;
    const fc = {
      type: 'FeatureCollection' as const,
      features: res.route.legs.map((l, k) => ({
        type: 'Feature' as const,
        properties: { color: lineColor(lineKind(l.seg, l.legal.status), dark), kind: lineKind(l.seg, l.legal.status), k },
        geometry: { type: 'LineString' as const, coordinates: l.coords },
      })),
    };
    const before = firstSymbolLayer(m);
    m.addSource('or-route', { type: 'geojson', data: fc });
    m.addLayer({ id: 'or-casing', type: 'line', source: 'or-route', filter: ['!=', ['get', 'kind'], 'asphalt'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': dark ? '#020617' : '#ffffff', 'line-width': 9 } }, before);
    m.addLayer({ id: 'or-asphalt', type: 'line', source: 'or-route', filter: ['==', ['get', 'kind'], 'asphalt'], layout: { 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 3, 'line-dasharray': [2, 1.5] } }, before);
    m.addLayer({ id: 'or-unknown', type: 'line', source: 'or-route', filter: ['==', ['get', 'kind'], 'unknown'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 4.5 } }, before);
    m.addLayer({ id: 'or-line', type: 'line', source: 'or-route', filter: ['==', ['get', 'kind'], 'dirt'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 5.5 } }, before);
    m.addLayer({ id: 'or-forbidden', type: 'line', source: 'or-route', filter: ['==', ['get', 'kind'], 'forbidden'], layout: { 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 5, 'line-dasharray': [1.4, 1] } }, before);
    const pin = (t: string, bg: string) => { const el = document.createElement('div'); el.className = 'pin'; el.style.background = bg; el.textContent = t; return el; };
    const first = res.route.legs[0].coords[0], lastLeg = res.route.legs[res.route.legs.length - 1];
    const a = new maplibregl.Marker({ element: pin('A', '#2563eb') }).setLngLat(first).addTo(m);
    const b = new maplibregl.Marker({ element: pin('B', '#0f172a') }).setLngLat(lastLeg.coords[lastLeg.coords.length - 1]).addTo(m);
    const popup = new maplibregl.Popup({ closeButton: false, offset: 8 });
    const onClick = (e: maplibregl.MapLayerMouseEvent) => {
      const k = Number(e.features?.[0]?.properties?.k);
      const l = res.route.legs[k]; if (!l) return;
      const div = document.createElement('div');
      const t1 = document.createElement('div'); t1.style.fontWeight = '700'; t1.textContent = `${CLASS_LABEL[l.seg.cls] ?? l.seg.cls}, ${SURFACE_LABEL(l.seg.surface)}`;
      const t2 = document.createElement('div'); t2.className = 'small'; t2.style.color = l.legal.status === 'forbidden' ? 'var(--zk)' : 'var(--text-2)'; t2.textContent = l.legal.reason;
      const t3 = document.createElement('div'); t3.className = 'xs'; t3.textContent = `${PASS_LABEL[res.legPass[k]]} · ${km(l.meters)}`;
      div.append(t1, t2, t3);
      popup.setLngLat(e.lngLat).setDOMContent(div).addTo(m);
    };
    for (const id of ['or-line', 'or-forbidden', 'or-asphalt', 'or-unknown']) m.on('click', id, onClick);
    return () => {
      for (const id of ['or-line', 'or-forbidden', 'or-asphalt', 'or-unknown']) m.off('click', id, onClick);
      popup.remove(); a.remove(); b.remove();
      removeLayers(m, ['or-forbidden', 'or-line', 'or-unknown', 'or-asphalt', 'or-casing'], ['or-route']);
    };
  }, [active, res, dark]);

  // tryb wybierania punktu pośredniego na mapie
  useEffect(() => {
    if (!map || !active || !picking) return;
    map.getCanvas().style.cursor = 'crosshair';
    const onClick = async (e: maplibregl.MapMouseEvent) => {
      const { lng, lat } = e.lngLat;
      setPicking(false);
      let name = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
      try { const r = await reverseGeocode(lat, lng); name = `okolice ${r.name}`; } catch { /* nazwa opcjonalna */ }
      setVia((v) => insertVia(v, { name, label: '', lat, lon: lng }, start, to));
    };
    map.once('click', onClick);
    return () => { map.off('click', onClick); map.getCanvas().style.cursor = ''; };
  }, [map, active, picking]); // eslint-disable-line react-hooks/exhaustive-deps
  useMapEffect((m) => {
    if (!active || !via.length) return;
    const ms = via.map((v, i) => {
      const el = document.createElement('div'); el.className = 'pin'; el.style.background = '#7c3aed'; el.style.width = '24px'; el.style.height = '24px'; el.style.fontSize = '11px'; el.textContent = String(i + 1);
      return new maplibregl.Marker({ element: el }).setLngLat([v.lon, v.lat]).addTo(m);
    });
    return () => ms.forEach((x) => x.remove());
  }, [active, via]);

  useEffect(() => {
    if (!map || !active || !res) return;
    const bb = new maplibregl.LngLatBounds();
    res.route.legs.forEach((l) => l.coords.forEach((c) => bb.extend(c)));
    map.fitBounds(bb, { padding: fitPadding(60), duration: 800, maxZoom: 14 });
  }, [map, active, res]);

  const advice = useMemo(() => res && offroadPrep({
    terrain: res.worst, vehicle, sunset: res.sunset, minTemp: res.minTemp,
    route: { forbiddenMeters: res.route.forbiddenMeters, roadMeters: res.route.byStatus.road, seconds: res.route.seconds, startAt: res.startAt },
  }), [res, vehicle]);

  const saveToDb = async () => {
    if (!res) return;
    const pts = res.route.legs.flatMap((l, k) => (k === 0 ? l.coords : l.coords.slice(1))).map(([lon, lat], i) => ({ lat, lon, t: res.startAt + i * 1000 }));
    const t: Track = { id: crypto.randomUUID(), name: `Plan: ${res.from.name === 'Moja lokalizacja' ? loc.name : res.from.name} → ${res.to.name}`, vehicle, notes: 'Trasa zaplanowana w aplikacji', createdAt: Date.now(), points: pts, stats: { ...computeStats(pts), seconds: res.route.seconds, movingSeconds: res.route.seconds, forbiddenMeters: res.route.forbiddenMeters } };
    await saveTrack(t);
    setSaved(true); onSaved();
  };
  const downloadGpx = () => {
    if (!res) return;
    const pts = res.route.legs.flatMap((l, k) => (k === 0 ? l.coords : l.coords.slice(1))).map(([lon, lat], i) => ({ lat, lon, t: res.startAt + i * 1000 }));
    const xml = toGpx({ id: 'x', name: `${res.from.name} - ${res.to.name}`, vehicle, notes: '', createdAt: Date.now(), points: pts, stats: computeStats(pts) });
    const url = URL.createObjectURL(new Blob([xml], { type: 'application/gpx+xml' }));
    const a = document.createElement('a'); a.href = url; a.download = `trasa-${res.to.name.replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase()}.gpx`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const r = res?.route;
  const forbiddenLegs = r ? r.legs.filter((l) => l.legal.status === 'forbidden') : [];

  return (
    <div className="stack">
      <div className="route-form">
        <div className="rail" />
        <PlaceSearch value={from} onChange={setFrom} placeholder="Moja lokalizacja" near={loc}
          icon={<span style={{ width: 12, height: 12, borderRadius: 6, border: '3px solid var(--accent)', display: 'block' }} />}
          extra={[{ label: 'Moja lokalizacja', icon: <Crosshair size={16} />, onPick: () => { setFrom(null); onLocate(); } }]} />
        <PlaceSearch value={to} onChange={setTo} placeholder="Dokąd? np. Żuromin" near={loc} icon={<Flag size={16} />} />
        <button className="icon-btn swap" aria-label="Zamień start i cel" onClick={() => { const a = from, b = to; setFrom(b); setTo(a ?? myPlace(loc)); setVia([...via].reverse()); }}><ArrowDownUp size={16} /></button>
      </div>
      {via.length > 0 && (
        <div className="via-list">
          {via.map((v, i) => (
            <div key={`${v.lat},${v.lon},${i}`} className="via">
              <span className="via-n">{i + 1}</span>
              <span className="grow ellipsis">Przez: {v.name}</span>
              <button className="icon-btn" aria-label="Usuń punkt pośredni" onClick={() => setVia(via.filter((_, k) => k !== i))}><X size={15} /></button>
            </div>
          ))}
        </div>
      )}
      <div className="row" style={{ gap: 8 }}>
        <button className={`btn sm grow ${picking ? 'primary' : ''}`} onClick={() => setPicking(!picking)} disabled={via.length >= 5}>
          <MapPinPlus size={15} /> {picking ? 'Stuknij mapę…' : 'Przez: z mapy'}
        </button>
        <ViaSearch near={to ? { lat: (start.lat + to.lat) / 2, lon: (start.lon + to.lon) / 2 } : start} disabled={via.length >= 5} onPick={(p) => setVia(insertVia(via, p, start, to))} />
      </div>
      {picking && <div className="note"><MapPinPlus size={16} /> Stuknij na mapie drogę, którą chcesz przejechać. Trasa poprowadzi przez ten punkt.</div>}
      <VehiclePicker value={vehicle} onChange={setVehicle} />
      <button className="btn primary block" disabled={!to || !!busy} onClick={plan}>
        {busy ? <><Loader2 size={16} className="spin" /> Pobieram mapę dróg {busy.total > 1 ? `${Math.round((busy.done / busy.total) * 100)}%` : ''}</> : <><RouteIcon size={16} /> Wyznacz trasę terenową</>}
      </button>

      {!to && !res && (
        <div className="empty">
          <div className="ico"><RouteIcon size={26} /></div>
          <h3>Trasa drogami polnymi i leśnymi</h3>
          <p className="small">Wpisz cel, np. „Żuromin”. Wyznaczymy trasę z przewagą dróg gruntowych, ocenimy przejezdność po ostatnich opadach i zaznaczymy na czerwono odcinki z zakazem wjazdu.</p>
        </div>
      )}
      {error && <div className="note error"><Info size={16} /><div><b>Nie udało się wyznaczyć trasy.</b><br />{error}</div></div>}

      {res && r && advice && (
        <>
          <section className={`card hero ps-${res.worst.level}`}>
            <div className="hero-band band" />
            <div className="hero-top">
              <div className="grow">
                <div className="hero-loc">{VEHICLE_LABEL[vehicle]} · start teraz</div>
                <h2>{PASS_LABEL[res.worst.level]}</h2>
                <p>{res.worst.reasons[0]}</p>
              </div>
            </div>
            <div className="metrics m4">
              <div className="metric"><div className="k">Dystans</div><div className="v">{km(r.meters)}</div></div>
              <div className="metric"><div className="k">Czas</div><div className="v sm">{formatDuration(r.seconds)}</div></div>
              <div className="metric"><div className="k">Gruntowe</div><div className="v">{Math.round((r.offroadMeters / Math.max(1, r.meters)) * 100)}<small>%</small></div></div>
              <div className="metric"><div className="k">Zakaz</div><div className="v" style={{ color: r.forbiddenMeters > 50 ? 'var(--zk)' : undefined }}>{r.forbiddenMeters > 50 ? km(r.forbiddenMeters) : '0'}</div></div>
            </div>
          </section>

          <div className="map-key">
            <span><i style={{ background: DIRT_COLOR[dark ? 'dark' : 'light'] }} />leśne, polne, gruntowe</span>
            <span><i style={{ background: UNKNOWN_COLOR[dark ? 'dark' : 'light'] }} />nawierzchnia nieznana</span>
            <span><i className="dash" style={{ color: ASPHALT_COLOR[dark ? 'dark' : 'light'] }} />łącznik asfaltowy</span>
            <span><i className="dash" style={{ color: FORBIDDEN_COLOR[dark ? 'dark' : 'light'] }} />zakaz</span>
          </div>

          <div className="section-title"><span>Komunikaty</span></div>
          <div className={`card msg ps-${res.worst.level}`}>
            <div className="msg-h"><PassBadge level={res.worst.level} /> <b>Przejezdność</b></div>
            {res.worst.reasons.map((x) => <p key={x}>{x}</p>)}
            <div className="xs">Przyjazd ok. {formatTime(res.startAt + r.seconds * 1000)}. Czas jest szacunkowy, w błocie jazda trwa dłużej.</div>
          </div>
          <div className={`card msg ${forbiddenLegs.length ? 'zk-card' : ''}`}>
            <div className="msg-h">{forbiddenLegs.length ? <Ban size={17} style={{ color: 'var(--zk)' }} /> : <ShieldCheck size={17} style={{ color: 'var(--r0)' }} />}<b>{forbiddenLegs.length ? `Zakaz wjazdu na ${km(r.forbiddenMeters)} trasy` : 'Bez zakazów w danych mapowych'}</b></div>
            {res.usedForbidden && <p><b>Nie znaleźliśmy trasy bez zakazów.</b> Pokazujemy najkrótszą możliwą, a odcinki z zakazem są zaznaczone na czerwono.</p>}
            {forbiddenLegs.length ? summarizeForbidden(r).map((x) => <p key={x.reason}><span className="badge zk">{km(x.meters)}</span> {x.reason}</p>)
              : <p>Trasa omija lasy bez potwierdzonego dopuszczenia ruchu, parki narodowe i rezerwaty. Na miejscu i tak zwracaj uwagę na znaki: dane mapowe nie zawierają wszystkich zakazów.</p>}
          </div>

          {r.asphaltMeters > 100 && (
            <div className="card msg">
              <div className="msg-h"><RouteIcon size={17} style={{ color: 'var(--accent)' }} /><b>Łączniki asfaltowe: {km(r.asphaltMeters)}</b></div>
              <p>Drogi asfaltowe i publiczne są użyte tylko tam, gdzie w danych mapowych nie ma połączenia drogami gruntowymi, np. przy moście na rzece.{r.longestAsphalt > 2000 ? ` Najdłuższy łącznik ma ${km(r.longestAsphalt)}.` : ''}</p>
              {r.asphaltMeters / r.meters > 0.35 && <p>Na tym kierunku brakuje ciągłych dróg gruntowych. Możesz wybrać pośredni cel w terenie (np. las lub wieś obok) albo inny kierunek.</p>}
            </div>
          )}

          <div className="section-title"><span>Jak się przygotować</span></div>
          <AdviceCard items={advice} />

          <div className="section-title"><span>Odcinki trasy</span></div>
          <div className="card">
            {groupLegs(r, res.legPass).map((g, k) => (
              <div className="segment" key={k}>
                <div className="km">{km(g.from).replace(' km', '')}–{km(g.to)}</div>
                <div>
                  <div className="where">{g.label}</div>
                  <div className="what" style={g.forbidden ? { color: 'var(--zk)' } : undefined}>{g.forbidden ? g.reason : SURFACE_LABEL(g.surface)}</div>
                </div>
                {g.forbidden ? <span className="badge zk">Zakaz</span> : <PassBadge level={g.pass} short />}
              </div>
            ))}
          </div>

          <div className="row" style={{ gap: 8 }}>
            <button className="btn grow" onClick={saveToDb} disabled={saved}>{saved ? <><Check size={16} /> W bazie śladów</> : <><Save size={16} /> Zapisz do bazy</>}</button>
            <button className="btn grow" onClick={downloadGpx}><Download size={16} /> GPX</button>
          </div>
          <div className="note"><Info size={16} /><div>Trasa wyznaczona z danych OpenStreetMap. Mogą one być niepełne lub nieaktualne: droga może być zamknięta, zarośnięta albo prywatna. Status prawny jest oceniany automatycznie i nie zastępuje znaków na miejscu.</div></div>
        </>
      )}
    </div>
  );
}

function samplePoints(r: OffroadRoute, n: number) {
  const out: Array<{ at: LngLat; m: number; sec: number }> = [];
  const step = r.meters / (n - 1 || 1);
  let acc = 0, sec = 0, next = 0;
  for (const l of r.legs) {
    if (acc + l.meters >= next) { out.push({ at: l.coords[Math.floor(l.coords.length / 2)], m: acc + l.meters / 2, sec: sec + l.seconds / 2 }); next += step; }
    acc += l.meters; sec += l.seconds;
  }
  return out.length ? out : [{ at: r.legs[0].coords[0], m: 0, sec: 0 }];
}

function summarizeForbidden(r: OffroadRoute) {
  const m = new Map<string, number>();
  for (const l of r.legs) if (l.legal.status === 'forbidden') m.set(l.legal.reason, (m.get(l.legal.reason) ?? 0) + l.meters);
  return [...m.entries()].map(([reason, meters]) => ({ reason, meters })).sort((a, b) => b.meters - a.meters);
}

function groupLegs(r: OffroadRoute, pass: Pass[]) {
  const out: Array<{ from: number; to: number; label: string; surface: string | null; forbidden: boolean; reason: string; pass: Pass }> = [];
  let acc = 0;
  r.legs.forEach((l, k) => {
    const label = isAsphalt(l.seg) && l.legal.status !== 'forbidden' ? `Łącznik asfaltowy (${(CLASS_LABEL[l.seg.cls] ?? 'droga').toLowerCase()})` : CLASS_LABEL[l.seg.cls] ?? l.seg.cls;
    const forbidden = l.legal.status === 'forbidden';
    const last = out[out.length - 1];
    if (last && last.label === label && last.forbidden === forbidden && last.pass === pass[k] && (!forbidden || last.reason === l.legal.reason)) last.to = acc + l.meters;
    else out.push({ from: acc, to: acc + l.meters, label, surface: l.seg.surface, forbidden, reason: l.legal.reason, pass: pass[k] });
    acc += l.meters;
  });
  // krótkie wstawki (< 150 m) doklejamy do sąsiadów, żeby lista była czytelna
  return out.filter((g) => g.forbidden || g.to - g.from >= 150 || out.length < 12);
}

function emptyState(): TerrainState {
  return { level: 0, reasons: ['Brak prognozy: nie udało się ocenić przejezdności. Pokazujemy tylko zakazy.'], rain24: 0, rain48: 0, snowCm: 0, soilTemp: null, moisture: null, frozen: false, thaw: false, gust: 0, storm: false };
}

/** Wstawia punkt pośredni tam, gdzie najmniej wydłuża trasę. */
function insertVia(via: Place[], p: Place, start: Place, to: Place | null): Place[] {
  const chain = [start, ...via, ...(to ? [to] : [])];
  if (chain.length < 2) return [...via, p];
  const d = (a: Place, b: Place) => Math.hypot((a.lon - b.lon) * Math.cos((a.lat * Math.PI) / 180), a.lat - b.lat);
  let best = via.length, bestCost = Infinity;
  for (let i = 0; i < chain.length - 1; i++) {
    const cost = d(chain[i], p) + d(p, chain[i + 1]) - d(chain[i], chain[i + 1]);
    if (cost < bestCost) { bestCost = cost; best = i; }
  }
  const out = [...via];
  out.splice(Math.min(best, via.length), 0, p);
  return out;
}

function ViaSearch({ near, onPick, disabled }: { near: { lat: number; lon: number }; onPick: (p: Place) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  if (!open) return <button className="btn sm grow" disabled={disabled} onClick={() => setOpen(true)}><Plus size={15} /> Przez: wpisz</button>;
  return (
    <div className="grow" style={{ minWidth: 0 }}>
      <PlaceSearch value={null} onChange={(p) => { if (p) { onPick(p); setOpen(false); } }} placeholder="Przez… (wieś, las)" near={near} autoFocus local />
    </div>
  );
}
