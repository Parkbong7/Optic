// Delete one checkup for good, after saying what it changes.

import { Modal, useToast } from '../../components/ui/forms';
import { Button } from '../../components/ui/primitives';
import { deleteExam, useDb } from '../../data/store';
import { examsOf } from '../../lib/domain';
import { addMonths, fmtDate } from '../../lib/format';
import type { Exam } from '../../types';

export function DeleteCheckupModal({ exam, onClose }: { exam: Exam | undefined; onClose: () => void }) {
  const s = useDb();
  const toast = useToast();
  const all = exam ? examsOf(s, exam.cust) : [];
  const wasLatest = !!exam && all.at(-1)?.id === exam.id;
  const before = all.at(-2);

  return (
    <Modal
      open={!!exam}
      onClose={onClose}
      role="alertdialog"
      title={`Delete the checkup of ${fmtDate(exam?.date ?? '')}?`}
      footer={
        <>
          <Button onClick={onClose}>Keep checkup</Button>
          <Button
            variant="danger"
            onClick={() => {
              if (exam) deleteExam(exam.id);
              toast.show('Checkup deleted');
              onClose();
            }}
          >
            Delete for good
          </Button>
        </>
      }
    >
      <p className="font-semibold text-bad">This cannot be undone.</p>
      <p className="mt-2">
        The power, eye conditions and notes of this visit by {s.customers.find((c) => c.id === exam?.cust)?.name ?? 'this customer'} are deleted. Bills and lens orders stay.
      </p>
      {wasLatest && (
        <p className="mt-2">
          {before
            ? `The checkup of ${fmtDate(before.date)} becomes the latest one, so the next checkup is due on ${fmtDate(addMonths(before.date, s.wa.months))}.`
            : 'This is the only checkup, so no checkup reminder will be sent until a new one is saved.'}
        </p>
      )}
    </Modal>
  );
}
