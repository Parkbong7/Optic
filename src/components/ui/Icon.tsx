// Line icons, paths copied from the reference demo.

const PATHS = {
  home: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 4-6 8-6s8 2 8 6',
  cal: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  pos: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  inv: 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6',
  lens: 'M2 13a4 4 0 1 0 8 0 4 4 0 1 0-8 0M14 13a4 4 0 1 0 8 0 4 4 0 1 0-8 0M10 12c1-1 3-1 4 0M2 12l2-6M22 12l-2-6',
  box: 'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10',
  exp: 'M3 7h18v12H3zM3 11h18M7 15h4',
  wa: 'M4 20l1.5-4.5A8 8 0 1 1 9 19zM9 10h6M9 13h4',
  rep: 'M4 20V10M10 20V4M16 20v-7M21 20H3',
  set: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 4.5a2.5 2.5 0 1 0 .01 0M8 14.5a2.5 2.5 0 1 0 .01 0',
  out: 'M10 4H5v16h5M15 8l4 4-4 4M19 12H9',
  lock: 'M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3',
  menu: 'M4 7h16M4 12h16M4 17h16',
  x: 'M6 6l12 12M18 6L6 18',
  plus: 'M12 5v14M5 12h14',
  find: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16 16l5 5',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  back: 'M15 5l-7 7 7 7',
  fwd: 'M9 5l7 7-7 7',
  wh: 'M12 3v4M12 17v4M3 12h4M17 12h4',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, className = '' }: { name: IconName; className?: string }) {
  return (
    <svg
      className={`size-5 shrink-0 fill-none stroke-current stroke-[1.8] [stroke-linecap:round] [stroke-linejoin:round] ${className}`}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
