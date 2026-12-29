// Modal dialog, form fields, table and toast. Built on the native <dialog> element.

import { Fragment, isValidElement, useEffect, useId, useRef, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { createContext, useCallback, useContext, useState } from 'react';
import { Button, Empty, SubmitButton } from './primitives';
import { Glasses } from './Glasses';
import { Icon } from './Icon';
import { usePhone } from '../../hooks/useMedia';

// ---------- Modal ----------

export function Modal({ open, onClose, title, children, footer, wide, role = 'dialog' }: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  /** Use 'alertdialog' for confirmations such as cancelling a bill. */
  role?: 'dialog' | 'alertdialog';
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      // Not the first button: a barcode scanner's Enter key would press it.
      d.focus();
    }
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      role={role}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className={`sheet m-auto outline-none w-[min(640px,calc(100vw-24px))] max-h-[calc(100%-24px)] overflow-hidden rounded-2xl border-0 bg-white p-0 text-ink shadow-[0_24px_70px_#0a1d4755] ${
        wide ? 'w-[min(860px,calc(100vw-24px))]' : ''
      }`}
    >
      {open && (
        <div className="flex max-h-[calc(100dvh-24px)] flex-col">
          <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-line bg-white px-5 py-4 max-sm:py-2 max-sm:pr-2 max-sm:pl-4">
            <h2 id={titleId} className="flex-1 text-[19px] max-sm:text-lg max-sm:leading-tight">
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="grid size-11 place-items-center rounded-[9px] hover:bg-blue2"
            >
              <Icon name="x" />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5 max-sm:p-4">{children}</div>
          {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line bg-white px-5 py-3.5 max-sm:px-4 max-sm:pt-3 max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))] max-sm:[&>button]:flex-1">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}

/** Modal whose footer holds Go back and a submit button, and which shows a form error. */
export function FormModal({ open, onClose, title, submitLabel, onSubmit, error, children, wide, disabled }: {
  open: boolean;
  onClose: () => void;
  title: string;
  submitLabel: string;
  /** May return a promise: until it settles the button shows "Saving…" and further clicks are ignored. */
  onSubmit: () => void | Promise<unknown>;
  error?: string | null;
  children: ReactNode;
  wide?: boolean;
  disabled?: boolean;
}) {
  // A ref as well as state: a fast double click arrives before React re-renders the disabled button.
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      wide={wide}
      footer={
        <>
          {error && (
            <p role="alert" className="mr-auto flex-1 self-center font-semibold text-bad max-sm:basis-full">
              {error}
            </p>
          )}
          <Button onClick={onClose}>Go back</Button>
          <SubmitButton form="modal-form" disabled={disabled || busy} aria-busy={busy}>
            {busy ? 'Saving…' : submitLabel}
          </SubmitButton>
        </>
      }
    >
      <form
        id="modal-form"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (busyRef.current) return;
          busyRef.current = true;
          setBusy(true);
          try {
            await onSubmit();
          } finally {
            busyRef.current = false;
            setBusy(false);
          }
        }}
      >
        {children}
      </form>
    </Modal>
  );
}

// ---------- Form fields ----------

export function Field({ label, error, hint, children, className = '' }: {
  label: string;
  error?: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={`block text-sm font-semibold ${className}`}>
      {label}
      <span className="mt-1 block font-normal">{children}</span>
      {hint && !error && <span className="mt-1 block text-[13px] font-normal text-mute">{hint}</span>}
      {error && (
        <span role="alert" className="mt-1 block text-[13px] font-semibold text-bad">
          {error}
        </span>
      )}
    </label>
  );
}

const CONTROL =
  'min-h-11 w-full rounded-[9px] border border-[#c3cfe4] bg-white px-3 py-2 text-base aria-[invalid=true]:border-bad';

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  const { className = '', ...rest } = props;
  if (props.type === 'checkbox' || props.type === 'radio') {
    return <input {...rest} className={`size-5 accent-blue ${className}`} />;
  }
  return <input {...rest} className={`${CONTROL} ${className}`} />;
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  const { className = '', ...rest } = props;
  return <select {...rest} className={`${CONTROL} ${className}`} />;
}

export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const { className = '', ...rest } = props;
  return <textarea {...rest} className={`${CONTROL} min-h-[76px] resize-y ${className}`} />;
}

/** Checkbox with its label, touch-sized. */
export function Check({ label, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode }) {
  return (
    <label className="flex min-h-11 items-center gap-2.5 text-sm font-semibold">
      <Input {...rest} type="checkbox" />
      <span>{label}</span>
    </label>
  );
}

export function FieldGrid({ children, cols = 'sm:grid-cols-2' }: { children: ReactNode; cols?: string }) {
  return <div className={`grid grid-cols-1 gap-3 ${cols}`}>{children}</div>;
}

// ---------- Pages of a list ----------

export const PAGE_ROWS = 10;

/** One page of a list. To start again at page 1 when a filter changes, give the list's component a `key` with the filter. */
export function usePages<T>(rows: T[], size = PAGE_ROWS) {
  const [wanted, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  // Rows can go away while a later page is open.
  const page = Math.min(wanted, pages - 1);
  const start = page ? page * size : 0;
  const shown = rows.slice(start, start + size);
  return { rows: shown, start, end: start + shown.length, page, pages, total: rows.length, setPage };
}

/** Page buttons at the top right of a list. Nothing to show when the list fits on one page. */
export function Pager({ start, end, page, pages, total, setPage }: Omit<ReturnType<typeof usePages>, 'rows'>) {
  if (pages < 2) return null;
  const step = (by: number, icon: 'back' | 'fwd', label: string, off: boolean) => (
    <button
      type="button"
      aria-label={label}
      disabled={off}
      onClick={() => setPage(page + by)}
      className="grid size-9 place-items-center rounded-[9px] border border-line bg-white hover:border-blue hover:text-blue disabled:opacity-40 disabled:hover:border-line disabled:hover:text-inherit max-md:size-11"
    >
      <Icon name={icon} className="size-4" />
    </button>
  );
  return (
    <nav aria-label="Pages" className="mb-2 flex items-center justify-end gap-2 text-sm">
      <span className="num mr-1 text-mute" aria-live="polite">{start + 1}-{end} of {total}</span>
      {step(-1, 'back', 'Previous page', page === 0)}
      <span className="num font-semibold whitespace-nowrap">Page {page + 1} of {pages}</span>
      {step(1, 'fwd', 'Next page', page === pages - 1)}
    </nav>
  );
}

// ---------- Table ----------

export interface Head {
  label: string;
  right?: boolean;
  /**
   * Where the cell goes on phones, where each row is a list entry: the title (its link covers the whole entry),
   * the figure at the end of the title line, the grey line below, coloured tags, labelled details, or buttons.
   */
  phone?: PhoneSlot;
}
type PhoneSlot = 'title' | 'end' | 'sub' | 'tag' | 'field' | 'action' | 'hide';

/** Default places: first column, last right-aligned column, Status, and unnamed columns (buttons). The rest are details. */
function phoneSlots(hs: Head[]): PhoneSlot[] {
  const end = hs.some((h) => h.phone === 'end') ? -1 : hs.findLastIndex((h) => h.right && !h.phone);
  return hs.map((h, i) => h.phone ?? (i === 0 ? 'title' : i === end ? 'end' : h.label === 'Status' ? 'tag' : h.label === '' ? 'action' : 'field'));
}

/** Nothing worth a line on a phone: '', '-' or a tag around one of them. */
function isBlank(c: ReactNode): boolean {
  if (c === null || c === undefined || c === false || c === '' || c === '-') return true;
  return isValidElement<{ children?: ReactNode }>(c) && typeof c.type === 'string' && isBlank(c.props.children);
}

const DETAIL_COLS = { 2: 'grid-cols-2', 3: 'grid-cols-3', 5: 'grid-cols-5' };

function PhoneList({ hs, rows, lead, cols }: { hs: Head[]; rows: ReactNode[][]; lead?: (row: number) => ReactNode; cols: keyof typeof DETAIL_COLS }) {
  const slots = phoneSlots(hs);
  return (
    <ul className="-my-1 divide-y divide-line2">
      {rows.map((r, ri) => {
        const at = (slot: PhoneSlot) => r.flatMap((c, i) => (slots[i] === slot && !isBlank(c) ? [{ c, i }] : []));
        const [sub, tag, field, action] = [at('sub'), at('tag'), at('field'), at('action')];
        return (
          <li key={ri} className="row-entry relative flex gap-3 py-3">
            {lead?.(ri)}
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-3">
                <div className="row-title min-w-0 font-semibold [overflow-wrap:anywhere]">{at('title').map(({ c, i }) => <Fragment key={i}>{c}</Fragment>)}</div>
                <div className="num shrink-0 text-right font-bold">{at('end').map(({ c, i }) => <Fragment key={i}>{c}</Fragment>)}</div>
              </div>
              {sub.length > 0 && (
                <p className="text-sm text-mute">
                  {sub.map(({ c, i }, n) => <Fragment key={i}>{n > 0 && ' · '}{c}</Fragment>)}
                </p>
              )}
              {tag.length > 0 && <div className="mt-1.5 flex flex-wrap items-center gap-1.5">{tag.map(({ c, i }) => <Fragment key={i}>{c}</Fragment>)}</div>}
              {field.length > 0 && (
                <dl className={`mt-2 grid gap-x-3 gap-y-1.5 ${DETAIL_COLS[cols]}`}>
                  {field.map(({ c, i }) => (
                    <div key={i} className="min-w-0">
                      <dt className="text-xs text-mute">{hs[i]?.label}</dt>
                      <dd className="text-sm font-medium [overflow-wrap:anywhere]">{c}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {action.length > 0 && <div className="row-action mt-2.5">{action.map(({ c, i }) => <Fragment key={i}>{c}</Fragment>)}</div>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function Table({ heads, rows: all, foot, empty = 'Nothing here yet.', lead, phoneCols = 2, whole }: {
  heads: (Head | string)[];
  rows: ReactNode[][];
  foot?: ReactNode;
  empty?: string;
  /** Picture before each row on phones, such as initials. */
  lead?: (row: number) => ReactNode;
  /** How many labelled details stand side by side on phones. */
  phoneCols?: keyof typeof DETAIL_COLS;
  /** Never split over pages: a statement that is read from top to bottom. */
  whole?: boolean;
}) {
  const phone = usePhone();
  const { rows, ...pager } = usePages(all, whole ? Infinity : PAGE_ROWS);
  const { start } = pager;
  const hs: Head[] = heads.map((h) => (typeof h === 'string' ? { label: h } : h));
  if (!rows.length) return <Empty>{empty}</Empty>;
  if (phone) return <><Pager {...pager} /><PhoneList key={start} hs={hs} rows={rows} lead={lead && ((i) => lead(start + i))} cols={phoneCols} /></>;
  return (
    <>
    <Pager {...pager} />
    <div className="overflow-x-auto">
      <table className="w-full border-collapse">
        <thead>
          <tr>
            {hs.map((h, i) => (
              <th
                key={i}
                scope="col"
                className={`whitespace-nowrap border-b border-line px-2.5 py-2 text-left text-[13px] font-semibold text-mute ${h.right ? 'text-right' : ''}`}
              >
                {h.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, ri) => (
            <tr key={start + ri} className="border-b border-line2 last:border-0">
              {r.map((c, ci) => (
                <td
                  key={ci}
                  className={`px-2.5 py-2.5 align-middle ${hs[ci]?.right ? 'num text-right' : ''}`}
                >
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {foot}
      </table>
    </div>
    </>
  );
}

// ---------- Toast ----------

interface ToastApi {
  show: (message: string) => void;
}
const ToastContext = createContext<ToastApi>({ show: () => undefined });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState('');
  const [tick, setTick] = useState(0);
  const show = useCallback((m: string) => {
    setMessage(m);
    setTick((t) => t + 1);
  }, []);
  // "Sending…" and the like stay up with the spectacles until the result replaces them.
  const waiting = message.endsWith('…');
  // Shown as a popover so it sits above an open dialog; showing it again puts it on top of newer ones.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el?.showPopover) return;
    if (el.matches(':popover-open')) el.hidePopover();
    if (message) el.showPopover();
  }, [message, tick]);
  useEffect(() => {
    if (!message) return;
    const t = window.setTimeout(() => setMessage(''), waiting ? 60000 : 3200);
    return () => window.clearTimeout(t);
  }, [message, tick]);
  return (
    <ToastContext.Provider value={{ show }}>
      {children}
      <div
        ref={box}
        popover="manual"
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed inset-auto top-[calc(1rem+env(safe-area-inset-top))] left-1/2 z-[60] m-0 w-max max-w-[90vw] -translate-x-1/2 overflow-visible border-0 bg-transparent p-0"
      >
        {message && (
          <p className="flex items-center gap-2.5 rounded-[10px] bg-navy px-4 py-3 font-semibold text-white shadow-lg">
            {waiting && <Glasses />}
            {message}
          </p>
        )}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  return useContext(ToastContext);
}
