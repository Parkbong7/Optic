// Modal dialog, form fields, table and toast. Built on the native <dialog> element.

import { useEffect, useId, useRef, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { createContext, useCallback, useContext, useState } from 'react';
import { Button, Empty, SubmitButton } from './primitives';
import { Hourglass } from './Hourglass';
import { Icon } from './Icon';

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
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      role={role}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className={`m-auto w-[min(640px,calc(100vw-24px))] max-h-[calc(100%-24px)] overflow-hidden rounded-2xl border-0 bg-white p-0 text-ink shadow-[0_24px_70px_#0a1d4755] ${
        wide ? 'w-[min(860px,calc(100vw-24px))]' : ''
      }`}
    >
      {open && (
        <div className="flex max-h-[calc(100vh-24px)] flex-col">
          <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-line bg-white px-5 py-4">
            <h2 id={titleId} className="flex-1 text-[19px]">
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
          <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
          {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line bg-white px-5 py-3.5">{footer}</div>}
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
  onSubmit: () => void;
  error?: string | null;
  children: ReactNode;
  wide?: boolean;
  disabled?: boolean;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      wide={wide}
      footer={
        <>
          {error && (
            <p role="alert" className="mr-auto flex-1 self-center font-semibold text-bad">
              {error}
            </p>
          )}
          <Button onClick={onClose}>Go back</Button>
          <SubmitButton form="modal-form" disabled={disabled}>
            {submitLabel}
          </SubmitButton>
        </>
      }
    >
      <form
        id="modal-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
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

// ---------- Table ----------

export interface Head {
  label: string;
  right?: boolean;
}

export function Table({ heads, rows, foot, empty = 'Nothing here yet.' }: {
  heads: (Head | string)[];
  rows: ReactNode[][];
  foot?: ReactNode;
  empty?: string;
}) {
  const hs = heads.map((h) => (typeof h === 'string' ? { label: h } : h));
  if (!rows.length) return <Empty>{empty}</Empty>;
  return (
    <div className="overflow-x-auto">
      <table className="stack w-full border-collapse">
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
            <tr key={ri} className="border-b border-line2 last:border-0">
              {r.map((c, ci) => (
                <td
                  key={ci}
                  data-label={hs[ci]?.label}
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
  // "Sending…" and the like stay up with an hourglass until the result replaces them.
  const waiting = message.endsWith('…');
  useEffect(() => {
    if (!message) return;
    const t = window.setTimeout(() => setMessage(''), waiting ? 60000 : 3200);
    return () => window.clearTimeout(t);
  }, [message, tick]);
  return (
    <ToastContext.Provider value={{ show }}>
      {children}
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed top-4 left-1/2 z-[60] max-w-[90vw] -translate-x-1/2"
      >
        {message && (
          <p className="flex items-center gap-2.5 rounded-[10px] bg-navy px-4 py-3 font-semibold text-white shadow-lg">
            {waiting && <Hourglass />}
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
