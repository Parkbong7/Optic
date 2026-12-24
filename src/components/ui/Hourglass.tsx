// Waiting animation: sand runs down, then the hourglass turns over. The motion is in index.css.

import { useId } from 'react';

/** The hourglass alone, in the text colour. Put it beside words that say what is happening. */
export function Hourglass({ className = 'size-5' }: { className?: string }) {
  const clip = useId();
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className={`hourglass shrink-0 ${className}`}>
      <clipPath id={clip}>
        <path d="M7.5 3.5h9V7c0 2.4-4 3.4-4 5s4 2.6 4 5v3.5h-9V17c0-2.4 4-3.4 4-5s-4-2.6-4-5z" />
      </clipPath>
      <g clipPath={`url(#${clip})`} fill="currentColor" opacity="0.55">
        <rect className="hourglass-top" x="6" y="4" width="12" height="8" />
        <rect className="hourglass-stream" x="11.6" y="11" width="0.8" height="9.5" />
        <rect className="hourglass-bottom" x="6" y="12" width="12" height="8" />
      </g>
      <g stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5.5 3h13M5.5 21h13" />
        <path d="M7 3v4c0 2.6 4 3.4 4 5s-4 2.4-4 5v4M17 3v4c0 2.6-4 3.4-4 5s4 2.4 4 5v4" />
      </g>
    </svg>
  );
}

/** Fills a waiting page or panel. */
export function Loading({ label = 'Loading…', className = 'py-16' }: { label?: string; className?: string }) {
  return (
    <div role="status" className={`flex flex-col items-center justify-center gap-3 text-center text-mute ${className}`}>
      <Hourglass className="size-14 text-blue" />
      <p className="font-semibold">{label}</p>
    </div>
  );
}
