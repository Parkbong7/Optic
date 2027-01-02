// Taking a payment on the card machine: pick the machine, wait while the customer pays, and show the result.
// The server saves the bill or receipt when the machine approves (functions/src/machinePay.ts), so closing the
// browser half way loses nothing: MachineWatch, in the app frame, picks the payment up again.

import { useEffect, useRef, useState } from 'react';
import { AsyncButton, Button } from './ui/primitives';
import { Field, Modal, Select, useToast } from './ui/forms';
import { Loading } from './ui/Glasses';
import { InvoiceModal } from '../pages/invoices/InvoiceModal';
import { forgetMachine, machineAction, pendingMachine, useDb, type MachineJob } from '../data/store';
import { inr } from '../lib/format';
import { newRequestId } from '../lib/requestId';
import type { MachinePay } from '../types';

const LAST_KEY = 'optical-crm-machine-last';
/** Paytm asks for 10 seconds between questions. */
const gap = (provider?: string) => (provider === 'pinelabs' ? 4000 : 10_000);
/** How long "the server does not know this payment" may last before it counts as never sent. */
const LOST_MS = 40_000;

const money = (n: number) => inr(n, n % 1 ? 2 : 0);

export function MachineModal({ job, resume, onClose, onSaved, onManual }: {
  job: MachineJob | null;
  /** A payment started earlier in this browser. */
  resume?: { id: string; kind: MachineJob['kind'] } | null;
  onClose: () => void;
  onSaved: (p: MachinePay) => void;
  /** Saves the bill or receipt without the machine, under this ID. */
  onManual?: (id: string) => Promise<unknown>;
}) {
  const s = useDb();
  const machines = s.cardMachine?.machines ?? [];
  const [machine, setMachine] = useState('');
  const [step, setStep] = useState<'choose' | 'waiting' | 'ended'>('choose');
  const [pay, setPay] = useState<MachinePay | null>(null);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const id = useRef('');
  const since = useRef(0);
  const saved = useRef(onSaved);
  saved.current = onSaved;
  const openId = job?.id ?? resume?.id ?? null;

  /** Moves the window on to what the server says. */
  const take = (r: Awaited<ReturnType<typeof machineAction>>, starting = false) => {
    if ('error' in r) {
      const never = starting && ['functions/failed-precondition', 'functions/invalid-argument', 'functions/permission-denied'].includes(r.code);
      const lost = r.code === 'functions/not-found' && Date.now() - since.current > LOST_MS;
      if (never || lost) {
        forgetMachine();
        setError(lost ? 'The payment was not sent to the machine.' : r.error);
        setStep('ended');
      } else if (r.code !== 'functions/not-found') setError(r.error);
      return;
    }
    if (r.id !== id.current) return;
    setPay(r);
    setError('');
    if (r.status === 'saved') return saved.current(r);
    if (r.status !== 'waiting') setStep('ended');
  };

  const send = async (machineId: string) => {
    if (!job) return;
    localStorage.setItem(LAST_KEY, machineId);
    since.current = Date.now();
    setPay(null);
    setError('');
    setConfirming(false);
    setStep('waiting');
    take(await machineAction('machineStart', { id: id.current, kind: job.kind, machine: machineId, input: job.input }), true);
  };

  useEffect(() => {
    if (!openId) return;
    id.current = openId;
    since.current = Date.now();
    setPay(null);
    setError('');
    setConfirming(false);
    const last = localStorage.getItem(LAST_KEY);
    const first = machines.find((m) => m.id === last) ?? machines[0];
    setMachine(first?.id ?? '');
    if (resume) setStep('waiting');
    else setStep('choose');
  }, [openId]);

  // While waiting, ask again and again until there is a final answer.
  const provider = pay?.provider ?? machines.find((m) => m.id === machine)?.provider;
  useEffect(() => {
    if (!openId || step !== 'waiting') return;
    let stopped = false;
    let timer = 0;
    const ask = async () => {
      const r = await machineAction('machineStatus', { id: id.current });
      if (stopped) return;
      take(r);
      timer = window.setTimeout(ask, gap(provider));
    };
    timer = window.setTimeout(ask, resume ? 0 : gap(provider));
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [openId, step, provider]);

  const stop = async (confirmed: boolean) => {
    const r = await machineAction('machineStop', { id: id.current, confirmed });
    if (!('error' in r) && r.confirm) return setConfirming(true);
    setConfirming(false);
    take(r);
  };

  const retry = () => {
    // A new attempt always has a new ID: the old one may still be looked up later.
    id.current = newRequestId();
    setPay(null);
    setError('');
    setStep('choose');
  };

  const amt = job?.amt ?? pay?.amt ?? 0;
  const mode = job?.mode ?? pay?.mode ?? '';
  const test = pay?.test ?? s.cardMachine?.test;
  const waiting = step === 'waiting';

  return (
    <Modal
      open={!!openId}
      // Not closed by a stray tap while the customer is paying: it must be stopped first.
      onClose={() => !waiting && onClose()}
      title="Payment on the card machine"
      footer={
        step === 'choose' ? (
          <>
            <Button onClick={onClose}>Go back</Button>
            <Button variant="primary" disabled={!machine} onClick={() => void send(machine)}>Send to machine</Button>
          </>
        ) : waiting ? (
          confirming ? (
            <>
              <Button onClick={() => setConfirming(false)}>Keep waiting</Button>
              <AsyncButton variant="danger" busyText="Stopping…" onClick={() => stop(true)}>It was not paid, stop</AsyncButton>
            </>
          ) : (
            <AsyncButton busyText="Checking…" onClick={() => stop(false)}>Stop this payment</AsyncButton>
          )
        ) : (
          <>
            <Button onClick={onClose}>Close</Button>
            {job && pay?.status !== 'check' && (
              <>
                {onManual && <AsyncButton busyText="Saving…" onClick={() => onManual(id.current)}>Save without the machine</AsyncButton>}
                <Button variant="primary" onClick={retry}>Try again</Button>
              </>
            )}
          </>
        )
      }
    >
      {test && <p className="mb-3 rounded-lg bg-blue2 px-3 py-2 text-sm font-semibold">Test mode: no real money is taken.</p>}
      {amt > 0 && (
        <p className="mb-4 text-center">
          <span className="block text-mute">{mode}</span>
          <strong className="num text-[34px] leading-tight">{money(amt)}</strong>
        </p>
      )}

      {step === 'choose' && (
        <Field label="Machine">
          <Select value={machine} onChange={(e) => setMachine(e.target.value)}>
            {machines.map((m) => (
              <option key={m.id} value={m.id}>{`${m.name} (${m.provider === 'paytm' ? 'Paytm' : 'Pine Labs'})`}</option>
            ))}
          </Select>
        </Field>
      )}

      {waiting && !confirming && (
        <>
          <Loading className="py-4" label={pay ? `Waiting for the customer to pay on ${pay.machine}` : 'Contacting the machine…'} />
          <p className="text-center text-sm text-mute">The bill is saved by itself when the payment is approved.</p>
          {pay?.note && <p className="mt-3 text-center text-sm font-semibold">{pay.note}</p>}
        </>
      )}
      {waiting && confirming && (
        <div role="alert">
          <p className="font-semibold">Look at the machine first.</p>
          <p className="mt-1.5">
            Cancel the payment on the machine if it is still asking for a card or showing a QR code. If the machine says it was paid,
            or printed a slip, choose Keep waiting.
          </p>
        </div>
      )}
      {step === 'ended' && (
        <div role="alert">
          <p className="font-semibold">{pay?.status === 'check' ? 'Paid, but the bill is not saved' : 'Not paid'}</p>
          <p className="mt-1.5">{error || pay?.note}</p>
          {pay?.status === 'check' ? (
            <p className="mt-1.5">It is listed at the top of the screen. Decide there what to do.</p>
          ) : (
            job && onManual && <p className="mt-1.5 text-sm text-mute">Use “Save without the machine” only if you have really received the money.</p>
          )}
        </div>
      )}
      {error && waiting && <p role="alert" className="mt-3 text-center text-sm font-semibold text-bad">{error}</p>}
    </Modal>
  );
}

/** In the app frame: finishes a payment after a reload, and lists payments that came without a bill. */
export function MachineWatch() {
  const s = useDb();
  const toast = useToast();
  // Read once, when the app opens. Payments started later have their own window.
  const [resume, setResume] = useState(pendingMachine);
  const [billId, setBillId] = useState<string | null>(null);
  const loose = s.machinePays ?? [];

  const resolve = async (p: MachinePay, action: 'save' | 'refunded') => {
    const r = await machineAction('machineResolve', { id: p.id, action });
    if ('error' in r) return toast.show(r.error);
    if (r.status === 'saved') {
      toast.show(r.kind === 'receipt' ? 'Payment added to the bill' : `Saved as ${r.no}`);
      setBillId(r.invoiceId);
    } else toast.show('Refund recorded');
  };

  return (
    <>
      {loose.map((p) => (
        <div key={p.id} role="alert" className="mb-4 rounded-xl border-2 border-bad bg-white p-4">
          <p className="font-bold">
            {money(p.amt)} was paid on {p.machine}, but it is not on any bill
          </p>
          <p className="mt-1 text-sm">{p.note}</p>
          <p className="mt-1 text-sm text-mute">
            {p.kind === 'receipt' ? 'Add it to the bill only if this balance has not already been saved another way.' : 'Save the bill only if you have not already made another one for this sale.'} Otherwise refund the customer on the machine, then record it here.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <AsyncButton busyText="Saving…" onClick={() => resolve(p, 'save')}>{p.kind === 'receipt' ? 'Add it to the bill' : 'Save the bill'}</AsyncButton>
            <AsyncButton busyText="Saving…" onClick={() => resolve(p, 'refunded')}>I refunded it on the machine</AsyncButton>
          </div>
        </div>
      ))}
      <MachineModal
        job={null}
        resume={resume}
        onClose={() => setResume(null)}
        onSaved={(p) => {
          setResume(null);
          toast.show(p.kind === 'receipt' ? 'Payment received and added to the bill' : `Payment received. Saved as ${p.no}`);
          setBillId(p.invoiceId);
        }}
      />
      <InvoiceModal invoiceId={billId} onClose={() => setBillId(null)} />
    </>
  );
}
