// Eye power display: the cylinder axis dial and the key values, as in the reference demo.

import type { Eye } from '../../types';
import { pw } from '../../lib/format';

function AxisDial({ eye }: { eye: Eye }) {
  const a = (eye.axis * Math.PI) / 180;
  const x = Math.cos(a) * 40;
  const y = Math.sin(a) * 40;
  const ticks = Array.from({ length: 12 }, (_, i) => {
    const r = ((i * 30) * Math.PI) / 180;
    return { x1: 60 + Math.cos(r) * 50, y1: 60 - Math.sin(r) * 50, x2: 60 + Math.cos(r) * 55, y2: 60 - Math.sin(r) * 55 };
  });
  return (
    <svg viewBox="0 0 120 120" role="img" aria-label={eye.cyl ? `Cylinder axis at ${eye.axis} degrees` : 'No cylinder axis'} className="block w-full">
      <circle cx="60" cy="60" r="55" fill="#132c63" />
      {ticks.map((t, i) => (
        <line key={i} {...t} stroke="#7dabf8" strokeWidth={2} />
      ))}
      <circle cx="60" cy="60" r="29" fill="#1d4ed8" />
      <circle cx="60" cy="60" r="13" fill="#0a1d47" />
      <circle cx="66" cy="54" r="4" fill="#fff" />
      {eye.cyl ? <line x1={60 - x} y1={60 + y} x2={60 + x} y2={60 - y} stroke="#fff" strokeWidth={3} strokeLinecap="round" /> : null}
    </svg>
  );
}

export function EyeCard({ name, eye }: { name: string; eye: Eye }) {
  return (
    <div className="relative grid items-center gap-4 rounded-2xl bg-navy p-4 text-white max-sm:p-3.5 sm:grid-cols-[minmax(0,132px)_minmax(0,1fr)]">
      {/* Phones show both eyes side by side, with a small dial in the corner. */}
      <div className="max-sm:absolute max-sm:top-3.5 max-sm:right-3.5 max-sm:w-11"><AxisDial eye={eye} /></div>
      <div className="min-w-0">
        <h3 className="font-semibold text-[#b9c9ec]">{name}</h3>
        <p className="num text-[32px] leading-tight font-bold max-sm:mt-1 max-sm:text-[28px]">{pw(eye.sph)}</p>
        <dl className="num mt-2 grid grid-cols-2 gap-x-4 gap-y-0.5 sm:grid-cols-4">
          <dt className="text-[13px] text-[#b9c9ec]">CYL</dt>
          <dd className="font-semibold whitespace-nowrap">{eye.cyl ? pw(eye.cyl) : '-'}</dd>
          <dt className="text-[13px] text-[#b9c9ec]">Axis</dt>
          <dd className="font-semibold whitespace-nowrap">{eye.cyl ? `${eye.axis}°` : '-'}</dd>
          <dt className="text-[13px] text-[#b9c9ec]">ADD</dt>
          <dd className="font-semibold whitespace-nowrap">{eye.add ? pw(eye.add) : '-'}</dd>
          <dt className="text-[13px] text-[#b9c9ec]">Vision</dt>
          <dd className="font-semibold whitespace-nowrap">{eye.va}</dd>
        </dl>
      </div>
    </div>
  );
}

/** Short text: "-1.75 / -0.50 × 90" as shown in customer tables. */
export function powerText(e: Eye | undefined): string {
  if (!e) return '-';
  return `${pw(e.sph)}${e.cyl ? ` / ${pw(e.cyl)} × ${e.axis}` : ''}`;
}
