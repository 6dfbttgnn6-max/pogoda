import { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource } from 'maplibre-gl';
import { Ban, Circle, Download, Eye, FileUp, Info, Pause, Play, ShieldCheck, Square, Trash2, Upload } from 'lucide-react';
import { useRecorder } from '../offroad/useRecorder';
import { computeStats, deleteTrack, fromGpx, listTracks, saveTrack, toGpx, type Track, type TrackPoint } from '../offroad/tracks';
import { VEHICLE_LABEL, type Vehicle } from '../offroad/legal';
import { CLASS_LABEL, VehiclePicker, km, useVehicle } from '../offroad/ui';
import { firstSymbolLayer, fitPadding, removeLayers, useMap, useMapEffect } from '../components/MapCanvas';
import { formatDuration, formatWhen } from '../lib/time';

export function TracksView({ active, refreshKey }: { active: boolean; refreshKey: number }) {
  const rec = useRecorder();
  const [vehicle] = useVehicle();
  const [tracks, setTracks] = useState<Track[]>([]);
  const [shown, setShown] = useState<Track | null>(null);
  const [saving, setSaving] = useState<TrackPoint[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const { map, dark } = useMap();

  const reload = () => listTracks().then(setTracks);
  useEffect(() => { reload(); }, [refreshKey]);
  useEffect(() => { if (active) rec.follow(); }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  const stats = useMemo(() => computeStats(rec.points), [rec.points]);

  // warstwy: bieżące nagranie + wybrany ślad
  useMapEffect((m) => {
    if (!active) return;
    const before = firstSymbolLayer(m);
    m.addSource('tr-shown', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    m.addSource('tr-live', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    m.addLayer({ id: 'tr-shown', type: 'line', source: 'tr-shown', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#2563eb', 'line-width': 5, 'line-opacity': 0.85 } }, before);
    m.addLayer({ id: 'tr-live-casing', type: 'line', source: 'tr-live', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': dark ? '#020617' : '#fff', 'line-width': 8 } }, before);
    m.addLayer({ id: 'tr-live', type: 'line', source: 'tr-live', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#e11d48', 'line-width': 4.5 } }, before);
    return () => removeLayers(m, ['tr-live', 'tr-live-casing', 'tr-shown'], ['tr-live', 'tr-shown']);
  }, [active, dark]);

  const line = (pts: TrackPoint[]) => ({ type: 'FeatureCollection' as const, features: pts.length > 1 ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: pts.map((p) => [p.lon, p.lat]) } }] : [] });
  useEffect(() => { (map?.getSource('tr-live') as GeoJSONSource | undefined)?.setData(line(rec.points)); }, [map, rec.points, active]);
  useEffect(() => {
    (map?.getSource('tr-shown') as GeoJSONSource | undefined)?.setData(line(shown?.points ?? []));
    if (map && shown && shown.points.length > 1) {
      const b = new maplibregl.LngLatBounds();
      shown.points.forEach((p) => b.extend([p.lon, p.lat]));
      map.fitBounds(b, { padding: fitPadding(60), duration: 700, maxZoom: 15 });
    }
  }, [map, shown, active]);

  // znacznik pozycji
  const marker = useRef<maplibregl.Marker | null>(null);
  useEffect(() => {
    if (!map || !active || !rec.pos) { marker.current?.remove(); marker.current = null; return; }
    const ll: [number, number] = [rec.pos.coords.longitude, rec.pos.coords.latitude];
    if (!marker.current) { const el = document.createElement('div'); el.className = 'loc-dot'; marker.current = new maplibregl.Marker({ element: el }).setLngLat(ll).addTo(map); }
    else marker.current.setLngLat(ll);
    if (!zoomed.current) { zoomed.current = true; map.flyTo({ center: ll, zoom: 15, duration: 900 }); }
    else if (rec.state === 'recording') map.easeTo({ center: ll, duration: 500 });
  }, [map, active, rec.pos, rec.state]);
  const zoomed = useRef(false);
  useEffect(() => () => { marker.current?.remove(); }, []);

  const stop = () => { const pts = rec.finish(); if (pts.length > 1) setSaving(pts); else { rec.discard(); setMsg('Za mało punktów, aby zapisać ślad.'); } };

  const exportGpx = (t: Track) => {
    const url = URL.createObjectURL(new Blob([toGpx(t)], { type: 'application/gpx+xml' }));
    const a = document.createElement('a'); a.href = url; a.download = `${t.name.replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase() || 'slad'}.gpx`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  const importGpx = async (f: File) => {
    try {
      if (f.size > 15 * 1024 * 1024) throw new Error('Plik jest za duży (maks. 15 MB).');
      const { name, points } = fromGpx(await f.text());
      const t: Track = { id: crypto.randomUUID(), name, vehicle, notes: 'Zaimportowano z pliku GPX', createdAt: Date.now(), points, stats: computeStats(points) };
      await saveTrack(t); await reload(); setShown(t); setMsg(`Zaimportowano „${name}” (${points.length} punktów).`);
    } catch (e) { setMsg((e as Error).message); }
  };

  const road = rec.road;

  return (
    <div className="stack">
      <section className={`card rec ${rec.state}`}>
        <div className="row between">
          <div>
            <div className="xs" style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.05em' }}>
              {rec.state === 'recording' ? <span style={{ color: '#e11d48' }}><Circle size={9} fill="#e11d48" /> Nagrywanie</span> : rec.state === 'paused' ? 'Wstrzymane' : 'Gotowe do nagrywania'}
            </div>
            <div className="rec-dist">{km(stats.meters)}</div>
          </div>
          <div className="row" style={{ gap: 8 }}>
            {rec.state === 'idle' && <button className="btn primary" onClick={rec.start}><Play size={16} /> Start</button>}
            {rec.state === 'recording' && <button className="btn" onClick={rec.pause}><Pause size={16} /> Pauza</button>}
            {rec.state === 'paused' && <button className="btn primary" onClick={rec.resume}><Play size={16} /> Wznów</button>}
            {rec.state !== 'idle' && <button className="btn" onClick={stop}><Square size={15} /> Zakończ</button>}
          </div>
        </div>
        <div className="metrics m4" style={{ marginTop: 12, borderTop: '1px solid var(--line)' }}>
          <div className="metric"><div className="k">Czas</div><div className="v sm">{formatDuration(stats.seconds)}</div></div>
          <div className="metric"><div className="k">Prędkość</div><div className="v">{currentKmh(rec.pos, rec.points)}<small>km/h</small></div></div>
          <div className="metric"><div className="k">Maks.</div><div className="v">{Math.round(stats.maxKmh)}<small>km/h</small></div></div>
          <div className="metric"><div className="k">GPS</div><div className="v sm">{rec.pos ? `±${Math.round(rec.pos.coords.accuracy)} m` : '—'}</div></div>
        </div>
      </section>

      {road && (
        <div className={`card msg ${road.status === 'forbidden' ? 'zk-card' : ''}`}>
          <div className="msg-h">{road.status === 'forbidden' ? <Ban size={17} style={{ color: 'var(--zk)' }} /> : <ShieldCheck size={17} style={{ color: 'var(--r0)' }} />}<b>{road.status === 'forbidden' ? 'Jesteś na drodze z zakazem wjazdu' : CLASS_LABEL[road.cls] ?? 'Droga'}</b></div>
          <p>{road.reason}</p>
        </div>
      )}
      {rec.error && <div className="note error"><Info size={16} /> {rec.error}</div>}
      {rec.state === 'recording' && !rec.wake && <div className="note"><Info size={16} /> Nie wygaszaj ekranu: przeglądarka wstrzymuje GPS, gdy telefon jest zablokowany.</div>}
      {rec.state === 'recording' && rec.wake && <div className="note"><Info size={16} /> Ekran pozostanie włączony podczas nagrywania. Nie przełączaj się na inne aplikacje.</div>}

      {saving && (
        <SaveForm points={saving} vehicle={vehicle} onCancel={() => { setSaving(null); rec.discard(); }}
          onSave={async (name, v, notes) => {
            const t: Track = { id: crypto.randomUUID(), name, vehicle: v, notes, createdAt: saving[0].t, points: saving, stats: computeStats(saving) };
            await saveTrack(t); rec.discard(); setSaving(null); await reload(); setShown(t); setMsg('Ślad zapisany w bazie.');
          }} />
      )}
      {msg && <div className="note"><Info size={16} /> {msg}</div>}

      <div className="section-title"><span>Baza śladów ({tracks.length})</span>
        <button className="btn ghost sm" onClick={() => fileRef.current?.click()}><Upload size={14} /> Import GPX</button>
        <input ref={fileRef} type="file" accept=".gpx,application/gpx+xml,application/xml,text/xml" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) importGpx(f); e.target.value = ''; }} />
      </div>
      {tracks.length === 0 ? (
        <div className="empty"><div className="ico"><FileUp size={26} /></div><h3>Brak zapisanych śladów</h3><p className="small">Nagraj przejazd przyciskiem Start albo zapisz zaplanowaną trasę z zakładki „Trasa”.</p></div>
      ) : tracks.map((t) => (
        <article key={t.id} className="card track" aria-current={shown?.id === t.id}>
          <div className="row">
            <div className="grow">
              <b className="ellipsis">{t.name}</b>
              <div className="xs">{formatWhen(t.createdAt)} · {VEHICLE_LABEL[t.vehicle]} · {km(t.stats.meters)}{t.stats.seconds ? ` · ${formatDuration(t.stats.seconds)}` : ''}{t.stats.forbiddenMeters ? ` · zakaz ${km(t.stats.forbiddenMeters)}` : ''}</div>
            </div>
          </div>
          <div className="row" style={{ gap: 6, marginTop: 8 }}>
            <button className="btn sm" onClick={() => setShown(shown?.id === t.id ? null : t)}><Eye size={14} /> {shown?.id === t.id ? 'Ukryj' : 'Na mapie'}</button>
            <button className="btn sm" onClick={() => exportGpx(t)}><Download size={14} /> GPX</button>
            <button className="icon-btn" style={{ marginLeft: 'auto' }} aria-label="Usuń ślad" onClick={async () => { if (confirm(`Usunąć „${t.name}”?`)) { await deleteTrack(t.id); if (shown?.id === t.id) setShown(null); reload(); } }}><Trash2 size={15} /></button>
          </div>
        </article>
      ))}
      <div className="note"><Info size={16} /><div>Baza śladów jest zapisana w tym telefonie (w pamięci przeglądarki). Usunięcie danych przeglądarki skasuje ślady, więc ważne trasy eksportuj do GPX.</div></div>
    </div>
  );
}

function SaveForm({ points, vehicle, onSave, onCancel }: { points: TrackPoint[]; vehicle: Vehicle; onSave: (n: string, v: Vehicle, notes: string) => void; onCancel: () => void }) {
  const s = computeStats(points);
  const [name, setName] = useState(`Przejazd ${new Date(points[0].t).toLocaleDateString('pl-PL')}`);
  const [v, setV] = useState<Vehicle>(vehicle);
  const [notes, setNotes] = useState('');
  return (
    <form className="card stack" onSubmit={(e) => { e.preventDefault(); onSave(name.trim() || 'Przejazd', v, notes.trim()); }}>
      <b>Zapisz ślad · {km(s.meters)}, {formatDuration(s.seconds)}</b>
      <input className="input" style={{ paddingLeft: 14 }} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} aria-label="Nazwa śladu" />
      <VehiclePicker value={v} onChange={setV} />
      <textarea className="input" style={{ padding: 12, height: 72, resize: 'vertical' }} placeholder="Notatki: stan drogi, przeszkody, błoto…" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="btn ghost" onClick={onCancel}>Odrzuć</button>
        <button type="submit" className="btn primary">Zapisz w bazie</button>
      </div>
    </form>
  );
}

/** Prędkość z GPS, a gdy telefon jej nie podaje: z dwóch ostatnich punktów śladu. */
function currentKmh(pos: GeolocationPosition | null, pts: TrackPoint[]): string {
  if (pos?.coords.speed != null && pos.coords.speed >= 0) return String(Math.round(pos.coords.speed * 3.6));
  if (pts.length < 2) return '—';
  const a = pts[pts.length - 2], b = pts[pts.length - 1];
  const dt = (b.t - a.t) / 1000;
  if (dt <= 0 || Date.now() - b.t > 20_000) return '0';
  const r = Math.PI / 180;
  const d = 2 * 6371008.8 * Math.asin(Math.sqrt(Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2));
  return String(Math.round((d / dt) * 3.6));
}
