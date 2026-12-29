// Charts used by the screens. Recharts is large, so it loads after the screen's figures are showing.

import { Suspense, lazy, type ReactNode } from 'react';
import { Loading } from '../ui/Glasses';
import type { TrendChartProps } from './TrendChart';

export const loadTrendChart = () => import('./TrendChart');
const LazyTrendChart = lazy(async () => ({ default: (await loadTrendChart()).TrendChart }));

export function TrendChart(props: TrendChartProps) {
  return (
    // The space is kept, including the "Show as table" line, so nothing jumps when the chart arrives.
    <Suspense fallback={<div style={{ height: (props.height ?? 230) + 40 }}><Loading label="Loading chart…" className="h-full" /></div>}>
      <LazyTrendChart {...props} />
    </Suspense>
  );
}

/** Horizontal share bars, e.g. where the money goes. Pure HTML, as in the reference. */
export function HBars({ rows, format, empty = 'No entries in this period.' }: {
  rows: [string, number][];
  format: (n: number) => string;
  empty?: string;
}): ReactNode {
  if (!rows.length) return <p className="px-3 py-7 text-center text-mute">{empty}</p>;
  const max = Math.max(1, ...rows.map((r) => r[1]));
  return (
    <div>
      {rows.map(([k, v]) => (
        <div key={k} className="grid grid-cols-[minmax(90px,150px)_minmax(0,1fr)_auto] items-center gap-2.5 py-1.5">
          <span className="text-sm">{k}</span>
          <i className="block h-4 min-w-[2px] rounded-r bg-blue" style={{ width: `${(Math.max(0, v) / max) * 100}%` }} />
          <b className="num text-sm">{format(v)}</b>
        </div>
      ))}
    </div>
  );
}
