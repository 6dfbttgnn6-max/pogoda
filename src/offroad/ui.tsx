import { Bike, Car, Mountain } from 'lucide-react';
import type { Pass } from './trafficability';
import { PASS_LABEL, PASS_SHORT } from './trafficability';
import { VEHICLE_LABEL, type LegalStatus, type Vehicle } from './legal';
import { useStored } from '../lib/store';

/** Kolory przejezdności. Czerwień zarezerwowana dla zakazów. */
export const PASS_COLOR: Record<'light' | 'dark', Record<Pass, string>> = {
  light: { 0: '#16a34a', 1: '#ca8a04', 2: '#ea580c', 3: '#7c3aed' },
  dark: { 0: '#22c55e', 1: '#facc15', 2: '#fb923c', 3: '#a78bfa' },
};
/** Kolory linii dróg: czerwone = zakaz, zielone = leśne/polne/gruntowe, niebieskie = asfalt i drogi publiczne. */
export const FORBIDDEN_COLOR = { light: '#dc2626', dark: '#ef4444' };
export const DIRT_COLOR = { light: '#16a34a', dark: '#22c55e' };
export const ASPHALT_COLOR = { light: '#2563eb', dark: '#60a5fa' };
/** Nawierzchnia nieoznaczona w danych: oliwkowa, między gruntem a asfaltem. */
export const UNKNOWN_COLOR = { light: '#84a32a', dark: '#bef264' };
export type LineKind = 'forbidden' | 'dirt' | 'unknown' | 'asphalt';
const PUBLIC_CLS = new Set(['minor', 'tertiary', 'secondary', 'primary', 'trunk', 'motorway']);
export function lineKind(seg: { cls: string; surface: string | null }, status: LegalStatus): LineKind {
  if (status === 'forbidden') return 'forbidden';
  if (seg.surface === 'unpaved' || seg.cls === 'track' || seg.cls === 'path') return 'dirt';
  if (seg.surface === 'paved') return 'asphalt';
  if (!seg.surface && ['minor', 'tertiary', 'service'].includes(seg.cls)) return 'unknown';
  if (PUBLIC_CLS.has(seg.cls)) return 'asphalt';
  return 'dirt';
}
export function lineColor(kind: LineKind, dark: boolean): string {
  const t = dark ? 'dark' : 'light';
  return kind === 'forbidden' ? FORBIDDEN_COLOR[t] : kind === 'asphalt' ? ASPHALT_COLOR[t] : kind === 'unknown' ? UNKNOWN_COLOR[t] : DIRT_COLOR[t];
}

export const STATUS_LABEL: Record<LegalStatus, string> = { ok: 'Dozwolona', road: 'Droga publiczna', forbidden: 'Zakaz wjazdu' };

export const CLASS_LABEL: Record<string, string> = {
  track: 'Droga polna / leśna', service: 'Droga dojazdowa', path: 'Ścieżka', minor: 'Droga lokalna',
  tertiary: 'Droga powiatowa', secondary: 'Droga wojewódzka', primary: 'Droga krajowa', trunk: 'Droga ekspresowa', motorway: 'Autostrada',
};
export const SURFACE_LABEL = (s: string | null) => (s === 'paved' ? 'utwardzona' : s === 'unpaved' ? 'gruntowa' : 'nawierzchnia nieznana');

export function PassBadge({ level, short }: { level: Pass; short?: boolean }) {
  return <span className={`badge ps-${level}`}>{short ? PASS_SHORT[level] : PASS_LABEL[level]}</span>;
}
export function ForbiddenBadge() {
  return <span className="badge zk">Zakaz</span>;
}

const ICON: Record<Vehicle, typeof Car> = { quad: Mountain, offroad4x4: Car, enduro: Bike };

export function useVehicle() {
  return useStored<Vehicle>('pd.vehicle', 'quad');
}

export function VehiclePicker({ value, onChange }: { value: Vehicle; onChange: (v: Vehicle) => void }) {
  return (
    <div className="seg seg-block" role="radiogroup" aria-label="Pojazd">
      {(Object.keys(VEHICLE_LABEL) as Vehicle[]).map((v) => {
        const I = ICON[v];
        return <button key={v} role="radio" aria-checked={value === v} aria-pressed={value === v} onClick={() => onChange(v)}><I size={15} /> {VEHICLE_LABEL[v]}</button>;
      })}
    </div>
  );
}

export const km = (m: number) => `${(m / 1000).toFixed(m < 10_000 ? 1 : 0).replace('.', ',')} km`;
