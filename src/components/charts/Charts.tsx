// Chart wrappers on Recharts. Each chart has a "Show as table" fallback, as in the reference demo.

import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { ReactNode } from 'react';
import { Table } from '../ui/forms';

export interface SeriesDef {
  key: string;
  name: string;
  color: string;
}

interface Props {
  kind: 'bar' | 'line';
  data: Record<string, string | number>[];
  series: SeriesDef[];
  format: (n: number) => string;
  axisFormat?: (n: number) => string;
  /** Fixed gap between y-axis ticks, e.g. 5000. The axis then runs from 0 to the next multiple above the largest value. */
  tickStep?: number;
  height?: number;
  label: string;
}

const AXIS = { fontSize: 12, fill: '#54627e' };

export function TrendChart({ kind, data, series, format, axisFormat, tickStep, height = 230, label }: Props) {
  const Chart = kind === 'bar' ? BarChart : LineChart;
  const top = tickStep
    ? Math.ceil(Math.max(0, ...data.flatMap((row) => series.map((s) => Number(row[s.key]) || 0))) / tickStep) * tickStep
    : undefined;
  const ticks = tickStep && top !== undefined ? Array.from({ length: top / tickStep + 1 }, (_, i) => i * tickStep) : undefined;
  return (
    <div>
      <div role="img" aria-label={label} style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <Chart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="#e4eaf6" vertical={false} />
            <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={18} />
            <YAxis
              tick={AXIS}
              tickLine={false}
              axisLine={false}
              width={56}
              domain={top !== undefined ? [0, top] : [0, 'auto']}
              ticks={ticks}
              tickFormatter={(v: number) => (axisFormat ?? format)(v)}
            />
            <Tooltip
              formatter={(v, name) => [format(Number(v)), String(name)]}
              contentStyle={{ background: '#0a1d47', border: 0, borderRadius: 8, color: '#fff', fontSize: 13 }}
              labelStyle={{ color: '#fff', fontWeight: 700 }}
              itemStyle={{ color: '#fff' }}
              cursor={{ fill: '#e8effd' }}
            />
            {series.length > 1 && <Legend iconType="square" wrapperStyle={{ fontSize: 13 }} />}
            {kind === 'bar'
              ? series.map((s) => <Bar key={s.key} dataKey={s.key} name={s.name} fill={s.color} radius={[4, 4, 0, 0]} maxBarSize={28} />)
              : series.map((s) => (
                  <Line key={s.key} dataKey={s.key} name={s.name} stroke={s.color} strokeWidth={2} dot={{ r: 4, fill: s.color, stroke: '#fff', strokeWidth: 2 }} connectNulls />
                ))}
          </Chart>
        </ResponsiveContainer>
      </div>
      <details className="mt-2">
        <summary className="min-h-8 cursor-pointer pt-1.5 text-sm font-semibold text-blue">Show as table</summary>
        <div className="mt-2">
          <Table
            heads={[{ label: 'Date' }, ...series.map((s) => ({ label: s.name, right: true }))]}
            rows={data.map((d) => [String(d.label), ...series.map((s) => format(Number(d[s.key] ?? 0)))])}
          />
        </div>
      </details>
    </div>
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
