import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource } from 'maplibre-gl';
import { Crosshair, Info, Loader2, ZoomIn } from 'lucide-react';
import { globalToLngLat, lngLatToTile, loadTiles } from '../offroad/tiles';
import { legalOf } from '../offroad/legal';
import { CLASS_LABEL, DIRT_COLOR, FORBIDDEN_COLOR, STATUS_LABEL, SURFACE_LABEL, UNKNOWN_COLOR, lineKind } from '../offroad/ui';
import { firstSymbolLayer, MapOverlay, removeLayers, useMap, useMapEffect } from '../components/MapCanvas';
import type { UserLocation } from '../lib/location';

const MIN_ZOOM = 12;
const MAX_TILES = 90;

export function OffroadMapView({ active, loc }: { active: boolean; loc: UserLocation }) {
  const { map, dark } = useMap();
  const [zoomOk, setZoomOk] = useState(false);
  const [loading, setLoading] = useState(false);
  const [counts, setCounts] = useState<{ ok: number; forbidden: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const reqId = useRef(0);

  useMapEffect((m) => {
    if (!active) return;
    const t = dark ? 'dark' : 'light';
    const c = { dirt: DIRT_COLOR[t], zk: FORBIDDEN_COLOR[t], unknown: UNKNOWN_COLOR[t] };
    m.addSource('or-roads', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    const before = firstSymbolLayer(m);
    m.addLayer({ id: 'or-roads-casing', type: 'line', source: 'or-roads', filter: ['!=', ['get', 'k'], 'asphalt'], minzoom: MIN_ZOOM, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': dark ? '#020617' : '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 3, 16, 8], 'line-opacity': 0.9 } }, before);
    m.addLayer({
      id: 'or-roads-unknown', type: 'line', source: 'or-roads', filter: ['==', ['get', 'k'], 'unknown'], minzoom: MIN_ZOOM,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': c.unknown, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.4, 16, 4.5] },
    }, before);
    m.addLayer({
      id: 'or-roads-ok', type: 'line', source: 'or-roads', filter: ['==', ['get', 'k'], 'dirt'], minzoom: MIN_ZOOM,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': c.dirt, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.6, 16, 5] },
    }, before);
    m.addLayer({
      id: 'or-roads-zk', type: 'line', source: 'or-roads', filter: ['==', ['get', 'k'], 'forbidden'], minzoom: MIN_ZOOM,
      layout: { 'line-join': 'round' },
      paint: { 'line-color': c.zk, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.6, 16, 5], 'line-dasharray': [1.6, 1] },
    }, before);
    const popup = new maplibregl.Popup({ closeButton: false, offset: 6 });
    const onClick = (e: maplibregl.MapLayerMouseEvent) => {
      const p = e.features?.[0]?.properties; if (!p) return;
      const div = document.createElement('div');
      const a = document.createElement('div'); a.style.fontWeight = '700'; a.textContent = `${CLASS_LABEL[p.cls] ?? p.cls}, ${SURFACE_LABEL(p.surf || null)}`;
      const b = document.createElement('div'); b.className = 'small'; b.style.color = p.st === 'forbidden' ? 'var(--zk)' : 'var(--text-2)'; b.style.marginTop = '2px';
      b.textContent = `${STATUS_LABEL[p.st as 'ok']}: ${p.reason}`;
      div.append(a, b);
      popup.setLngLat(e.lngLat).setDOMContent(div).addTo(m);
    };
    const enter = () => (m.getCanvas().style.cursor = 'pointer');
    const leave = () => (m.getCanvas().style.cursor = '');
    for (const id of ['or-roads-ok', 'or-roads-zk', 'or-roads-unknown']) { m.on('click', id, onClick); m.on('mouseenter', id, enter); m.on('mouseleave', id, leave); }

    const refresh = async () => {
      const z = m.getZoom();
      setZoomOk(z >= MIN_ZOOM);
      if (z < MIN_ZOOM) return;
      const b = m.getBounds();
      const [x0, y0] = lngLatToTile(b.getWest(), b.getNorth());
      const [x1, y1] = lngLatToTile(b.getEast(), b.getSouth());
      const list: Array<[number, number]> = [];
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) list.push([x, y]);
      if (list.length > MAX_TILES) return;
      const id = ++reqId.current;
      setLoading(true); setErr(null);
      try {
        const tiles = await loadTiles(list);
        if (id !== reqId.current) return;
        let ok = 0, forbidden = 0;
        const features = [];
        for (const t of tiles) for (const s of t.segs) {
          if (!relevantForMap(s)) continue;
          const l = legalOf(s);
          const k = lineKind(s, l.status);
          if (k === 'forbidden') forbidden++; else if (k === 'dirt') ok++;
          features.push({
            type: 'Feature' as const,
            properties: { st: l.status, k, cls: s.cls, surf: s.surface ?? '', reason: l.reason },
            geometry: { type: 'LineString' as const, coordinates: [globalToLngLat(s.ax, s.ay), globalToLngLat(s.bx, s.by)] },
          });
        }
        (m.getSource('or-roads') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features });
        setCounts({ ok, forbidden });
      } catch (e) {
        if (id === reqId.current) setErr((e as Error).message);
      } finally { if (id === reqId.current) setLoading(false); }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onMove = () => { clearTimeout(timer); timer = setTimeout(refresh, 350); };
    m.on('moveend', onMove);
    refresh();
    return () => {
      clearTimeout(timer);
      m.off('moveend', onMove);
      for (const id of ['or-roads-ok', 'or-roads-zk', 'or-roads-unknown']) { m.off('click', id, onClick); m.off('mouseenter', id, enter); m.off('mouseleave', id, leave); }
      popup.remove();
      removeLayers(m, ['or-roads-zk', 'or-roads-ok', 'or-roads-unknown', 'or-roads-casing'], ['or-roads']);
    };
  }, [active, dark]);

  // przy pierwszym wejściu przybliż do użytkownika (czekamy na GPS, jeśli jeszcze go nie ma)
  const done = useRef(false);
  useEffect(() => {
    if (!active || !map || done.current) return;
    if (loc.source === 'default' && Date.now() - mountedAt.current < 6000) return;
    done.current = true;
    if (map.getZoom() < MIN_ZOOM || loc.source !== 'default') map.flyTo({ center: [loc.lon, loc.lat], zoom: 13, duration: 900 });
  }, [active, map, loc.lat, loc.lon, loc.source]);
  const mountedAt = useRef(Date.now());

  return (
    <>
      {active && (
        <MapOverlay>
          {!zoomOk && <div className="map-loading" style={{ cursor: 'pointer' }} onClick={() => map?.flyTo({ center: map.getCenter(), zoom: 13 })}><ZoomIn size={15} /> Przybliż mapę, aby zobaczyć drogi terenowe</div>}
          {zoomOk && loading && <div className="map-loading"><Loader2 size={15} className="spin" /> Analizuję drogi w tym obszarze…</div>}
        </MapOverlay>
      )}
      <div className="stack">
        <div className="section-title" style={{ marginTop: 0 }}><span>Drogi terenowe w widocznym obszarze</span></div>
        <div className="card legend-card">
          <div className="lg"><i style={{ background: DIRT_COLOR[dark ? 'dark' : 'light'] }} />Drogi leśne, polne i gruntowe (dozwolone)</div>
          <div className="lg"><i style={{ background: UNKNOWN_COLOR[dark ? 'dark' : 'light'] }} />Nawierzchnia nieznana (może być gruntowa)</div>
          <div className="lg"><i className="dash" style={{ color: FORBIDDEN_COLOR[dark ? 'dark' : 'light'] }} />Zakaz wjazdu (las bez znaku, rezerwat, ścieżka)</div>
          {counts && zoomOk && <div className="xs" style={{ marginTop: 6 }}>W widoku: {counts.ok} odcinków gruntowych dozwolonych, <span style={{ color: 'var(--zk)' }}>{counts.forbidden} z zakazem</span>.</div>}
        </div>
        {err && <div className="note error"><Info size={16} /> {err}</div>}
        <button className="btn" onClick={() => map?.flyTo({ center: [loc.lon, loc.lat], zoom: 14 })}><Crosshair size={16} /> Pokaż moją okolicę</button>
        <div className="note"><Info size={16} /><div>Stuknij drogę, żeby zobaczyć jej typ i status prawny. Drogi leśne oznaczamy jako zakazane, bo dane mapowe nie zawierają informacji o znakach przy wjeździe. Jeśli znak dopuszcza ruch, możesz jechać.</div></div>
      </div>
    </>
  );
}

/** Na mapie pokazujemy drogi istotne dla jazdy terenowej, bez chodników, dróg rowerowych i uliczek osiedlowych. */
function relevantForMap(s: { cls: string; subclass: string | null; surface: string | null; zone: string }): boolean {
  if (s.cls === 'track') return true;
  if (s.cls === 'path') return s.subclass === 'path' || s.subclass === 'bridleway' || s.subclass === 'track';
  if (s.cls === 'service') return s.surface === 'unpaved' || s.zone !== 'none';
  // asfalt pomijamy; drogi bez oznaczonej nawierzchni pokazujemy poza osiedlami (mogą być gruntowe)
  if (s.surface === 'unpaved') return ['minor', 'tertiary'].includes(s.cls);
  if (!s.surface) return (s.cls === 'minor' && s.subclass === 'unclassified') || s.cls === 'tertiary';
  return false;
}
