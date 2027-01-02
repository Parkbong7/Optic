// The customer's eye report on screen (last checkup), with print (A4 or thermal), PDF download and sending on WhatsApp.

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { EyeReportA4, EyeReportSlip } from '../../components/EyeReportDocument';
import { AsyncButton, Chips, TextButton } from '../../components/ui/primitives';
import { Modal, useToast } from '../../components/ui/forms';
import { downloadEyeReport, sendEyeReport, useDb } from '../../data/store';
import { useAccess } from '../../hooks/useAccess';
import { usePhone } from '../../hooks/useMedia';
import { eyeReportView } from '../../lib/eyeReport';
import { printsByShare } from '../../lib/print';

type Layout = 'A4' | 'Thermal';

export function EyeReportModal({ open, onClose, customerId }: { open: boolean; onClose: () => void; customerId: string }) {
  const s = useDb();
  const { can } = useAccess();
  const phone = usePhone();
  const toast = useToast();
  const [layout, setLayout] = useState<Layout>('A4');
  const [actual, setActual] = useState(false);
  useEffect(() => {
    if (!open) setActual(false);
  }, [open]);

  const v = open ? eyeReportView(s, customerId) : null;
  if (!v) return <Modal open={false} onClose={onClose} title="Eye report">{null}</Modal>;

  const canSend = can('customers', 2) && s.customers.find((c) => c.id === customerId)?.optIn;
  // Phones print the A4 PDF from their share menu; the thermal slip has no PDF, so it prints from the page.
  const print = async () => {
    if (layout !== 'A4' || !printsByShare()) return window.print();
    toast.show("Choose Print, or your printer's app");
    const err = await downloadEyeReport(customerId, true);
    if (err) toast.show(err);
  };
  const fit = phone && layout === 'A4' && !actual;
  const doc = layout === 'Thermal' ? <EyeReportSlip v={v} company={s.company} /> : <EyeReportA4 v={v} company={s.company} />;

  return (
    <>
      <Modal
        open
        onClose={onClose}
        wide={layout === 'A4'}
        title={`Eye report, ${v.customer.name}`}
        footer={
          <>
            <div className="mr-auto flex items-center gap-2 max-sm:w-full">
              <span className="text-sm whitespace-nowrap text-mute">Print as</span>
              <Chips value={layout} options={['A4', 'Thermal'] as const} onChange={setLayout} label="Print layout" />
              {phone && layout === 'A4' && (
                <TextButton className="ml-auto text-sm" onClick={() => setActual((x) => !x)}>{actual ? 'Fit to screen' : 'Full size'}</TextButton>
              )}
            </div>
            {canSend && (
              <AsyncButton icon="wa" busyText="Sending…" onClick={() => sendEyeReport(customerId).then((msg) => toast.show(msg))}>
                Send on WhatsApp
              </AsyncButton>
            )}
            <AsyncButton busyText="Preparing…" onClick={() => downloadEyeReport(customerId).then((err) => err && toast.show(err))}>Download PDF</AsyncButton>
            <AsyncButton variant="primary" busyText="Preparing…" onClick={print}>Print</AsyncButton>
          </>
        }
      >
        <div className="-m-5 overflow-x-auto bg-wash p-4 max-sm:-m-4 max-sm:p-3">
          <div className={`mx-auto shadow-[0_2px_16px_#0a1d4722] ${layout === 'Thermal' ? 'w-[300px]' : 'min-w-[720px]'}`} style={fit ? { zoom: (window.innerWidth - 24) / 720 } : undefined}>{doc}</div>
        </div>
      </Modal>
      {createPortal(<div className="print-root" data-layout={layout === 'Thermal' ? 'thermal' : 'a4'}>{doc}</div>, document.body)}
    </>
  );
}
