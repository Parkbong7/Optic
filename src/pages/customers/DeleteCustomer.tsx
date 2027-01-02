// Delete a customer for good, after saying exactly what goes and what stays.

import { useEffect, useState } from 'react';
import { Modal, useToast } from '../../components/ui/forms';
import { AsyncButton, Button } from '../../components/ui/primitives';
import { deleteCustomer, useDb } from '../../data/store';
import { deleteBlock, examsOf } from '../../lib/domain';
import type { Customer } from '../../types';

export function DeleteCustomerModal({ open, onClose, customer, onDeleted }: {
  open: boolean;
  onClose: () => void;
  customer: Customer;
  onDeleted: () => void;
}) {
  const s = useDb();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) setError(null);
  }, [open]);

  const mine = (xs: { cust: string }[]) => xs.filter((x) => x.cust === customer.id).length;
  const block = deleteBlock(s, customer.id);
  const bills = mine(s.invoices);

  return (
    <Modal
      open={open}
      onClose={onClose}
      role="alertdialog"
      title={`Delete ${customer.name}?`}
      footer={
        <>
          <Button onClick={onClose}>{block ? 'Close' : 'Keep customer'}</Button>
          {!block && (
            <AsyncButton
              variant="danger"
              busyText="Deleting…"
              onClick={async () => {
                const err = await deleteCustomer(customer.id);
                if (err) return setError(err);
                toast.show(`${customer.name} deleted`);
                onDeleted();
              }}
            >
              Delete for good
            </AsyncButton>
          )}
        </>
      }
    >
      {block ? (
        <p>This customer cannot be deleted yet. {block}</p>
      ) : (
        <>
          <p className="font-semibold text-bad">This cannot be undone.</p>
          <p className="mt-2">Deleted: the customer, and everything in their eye history ({examsOf(s, customer.id).length} checkups), visits ({mine(s.appts)}) and WhatsApp messages ({mine(s.msgs)}).</p>
          <p className="mt-2">Kept: {bills ? `their bills (${bills})` : 'any bills'} and lens orders, with the customer's name and phone, so your sales and GST records stay correct.</p>
        </>
      )}
      {error && <p role="alert" className="mt-3 font-semibold text-bad">{error}</p>}
    </Modal>
  );
}
