import { useCallback, useEffect, useRef, useState } from 'react';
import { acceptPoint, clearLive, loadLive, saveLive, type TrackPoint } from './tracks';
import { roadAt, type RoadAt } from './locate';

export type RecState = 'idle' | 'recording' | 'paused';

type WakeLockSentinelLike = { release: () => Promise<void> };

/**
 * Nagrywanie śladu GPS. Uwaga: przeglądarka wstrzymuje GPS, gdy ekran jest wygaszony
 * lub aplikacja w tle, dlatego prosimy system o niewygaszanie ekranu (Wake Lock).
 */
export function useRecorder() {
  const [state, setState] = useState<RecState>('idle');
  const [points, setPoints] = useState<TrackPoint[]>([]);
  const [pos, setPos] = useState<GeolocationPosition | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [road, setRoad] = useState<RoadAt | null>(null);
  const [wake, setWake] = useState(false);
  const watch = useRef<number | null>(null);
  const lock = useRef<WakeLockSentinelLike | null>(null);
  const stateRef = useRef<RecState>('idle');
  const pts = useRef<TrackPoint[]>([]);
  const lastSave = useRef(0);
  const lastRoadCheck = useRef(0);
  const lastStatus = useRef<string | null>(null);

  stateRef.current = state;

  // odzyskanie przerwanego nagrania
  useEffect(() => {
    loadLive().then((p) => { if (p.length > 1) { pts.current = p; setPoints(p); setState('paused'); } });
  }, []);

  const requestWake = useCallback(async () => {
    try {
      const wl = (navigator as unknown as { wakeLock?: { request: (t: 'screen') => Promise<WakeLockSentinelLike> } }).wakeLock;
      if (!wl) { setWake(false); return; }
      lock.current = await wl.request('screen');
      setWake(true);
    } catch { setWake(false); }
  }, []);

  useEffect(() => {
    const onVis = () => { if (document.visibilityState === 'visible' && stateRef.current === 'recording') requestWake(); };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [requestWake]);

  const onPos = useCallback((p: GeolocationPosition) => {
    setPos(p);
    setError(null);
    const pt: TrackPoint = { lat: p.coords.latitude, lon: p.coords.longitude, t: p.timestamp, alt: p.coords.altitude, acc: p.coords.accuracy, spd: p.coords.speed };
    if (stateRef.current === 'recording' && acceptPoint(pts.current[pts.current.length - 1], pt)) {
      pts.current = [...pts.current, pt];
      setPoints(pts.current);
      if (Date.now() - lastSave.current > 10_000) { lastSave.current = Date.now(); saveLive(pts.current); }
    }
    if (Date.now() - lastRoadCheck.current > 8_000) {
      lastRoadCheck.current = Date.now();
      roadAt(pt.lon, pt.lat).then((r) => {
        setRoad(r);
        const st = r?.status ?? null;
        if (st === 'forbidden' && lastStatus.current !== 'forbidden' && stateRef.current === 'recording') navigator.vibrate?.([200, 100, 200]);
        lastStatus.current = st;
      }).catch(() => {});
    }
  }, []);

  const startWatch = useCallback(() => {
    if (watch.current != null) return;
    if (!('geolocation' in navigator)) { setError('To urządzenie nie udostępnia lokalizacji.'); return; }
    watch.current = navigator.geolocation.watchPosition(onPos, (e) => {
      setError(e.code === e.PERMISSION_DENIED ? 'Brak zgody na lokalizację. Zezwól na nią w ustawieniach przeglądarki.' : 'Nie udało się ustalić pozycji GPS. Wyjdź na otwarty teren.');
    }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
  }, [onPos]);

  const stopWatch = useCallback(() => {
    if (watch.current != null) navigator.geolocation.clearWatch(watch.current);
    watch.current = null;
  }, []);

  const start = useCallback(() => { pts.current = []; setPoints([]); setState('recording'); startWatch(); requestWake(); }, [startWatch, requestWake]);
  const resume = useCallback(() => { setState('recording'); startWatch(); requestWake(); }, [startWatch, requestWake]);
  const pause = useCallback(() => { setState('paused'); saveLive(pts.current); lock.current?.release().catch(() => {}); setWake(false); }, []);
  const finish = useCallback(() => {
    const out = pts.current;
    setState('idle'); stopWatch(); lock.current?.release().catch(() => {}); setWake(false);
    return out;
  }, [stopWatch]);
  const discard = useCallback(() => { pts.current = []; setPoints([]); clearLive(); }, []);

  useEffect(() => () => { stopWatch(); lock.current?.release().catch(() => {}); }, [stopWatch]);

  return { state, points, pos, error, road, wake, start, resume, pause, finish, discard, follow: startWatch };
}
