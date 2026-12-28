// Waiting animation: a pair of spectacles whose eyes look left and right, then blink. The motion is
// in index.css. The first screen in index.html shows the same drawing before the app has loaded.

/** The spectacles alone, in the text colour. Put them beside words that say what is happening. */
export function Glasses({ className = 'size-5' }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className={`shrink-0 ${className}`}>
      <g fill="currentColor" className="glasses-eyes">
        <circle cx="6.5" cy="13" r="1.7" />
        <circle cx="17.5" cy="13" r="1.7" />
      </g>
      <g stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="6.5" cy="13" r="4.6" fill="currentColor" fillOpacity="0.12" />
        <circle cx="17.5" cy="13" r="4.6" fill="currentColor" fillOpacity="0.12" />
        <path d="M11.1 12.4c.5-.6 1.3-.6 1.8 0M2 11.8 1 8.6M22 11.8l1-3.2" />
      </g>
    </svg>
  );
}

/** Fills a waiting page or panel. */
export function Loading({ label = 'Loading…', className = 'py-16' }: { label?: string; className?: string }) {
  return (
    <div role="status" className={`flex flex-col items-center justify-center gap-1 text-center text-mute ${className}`}>
      <Glasses className="size-20 text-blue" />
      <p className="font-semibold">{label}</p>
    </div>
  );
}
