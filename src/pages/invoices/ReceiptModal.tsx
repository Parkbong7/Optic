// A balance receipt on screen, with print (A4 or thermal). Opened after a balance is collected,
// from the bill it belongs to, and from the receipts list on the Invoices page.

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ReceiptA4, ReceiptSlip } from '../../components/ReceiptDocument';
import { Button, Chips, TextButton } from '../../components/ui/primitives';
import { Modal } from '../../components/ui/forms';
import { useDb } from '../../data/store';
import { usePhone } from '../../hooks/useMedia';
import { billedTo } from '../../lib/domain';
import { receiptView } from '../../lib/invoiceView';

type Layout = 'A4' | 'Thermal';

export interface ReceiptRef {
  invoiceId: string;
  no: string;
}

export function ReceiptModal({ receipt, onClose }: { receipt: ReceiptRef | null; onClose: () => void }) {
  const s = useDb();
  const phone = usePhone();
  const [layout, setLayout] = useState<Layout>('Thermal');
  const [actual, setActual] = useState(false);
  useEffect(() => {
    if (!receipt) setActual(false);
  }, [receipt]);

  const inv = receipt ? s.invoices.find((x) => x.id === receipt.invoiceId) : undefined;
  const cust = inv ? billedTo(s, inv) : undefined;
  const v = inv && receipt ? receiptView(inv, receipt.no, cust) : null;
  if (!v) return <Modal open={false} onClose={onClose} title="Receipt">{null}</Modal>;

  const fit = phone && layout === 'A4' && !actual;
  const doc = layout === 'Thermal' ? <ReceiptSlip v={v} company={s.company} /> : <ReceiptA4 v={v} company={s.company} />;

  return (
    <>
      <Modal
        open
        onClose={onClose}
        wide={layout === 'A4'}
        title={`Receipt ${v.no}`}
        footer={
          <>
            <div className="mr-auto flex items-center gap-2 max-sm:w-full">
              <span className="text-sm whitespace-nowrap text-mute">Print as</span>
              <Chips value={layout} options={['A4', 'Thermal'] as const} onChange={setLayout} label="Print layout" />
              {phone && layout === 'A4' && (
                <TextButton className="ml-auto text-sm" onClick={() => setActual((x) => !x)}>{actual ? 'Fit to screen' : 'Full size'}</TextButton>
              )}
            </div>
            <Button onClick={() => window.print()}>Print</Button>
            {!phone && <Button variant="primary" onClick={onClose}>Done</Button>}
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
