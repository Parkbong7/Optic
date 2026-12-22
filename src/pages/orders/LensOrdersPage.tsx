// Lens orders (PDF p.2, p.6): each pair moves through ordered, in lab, fitting, ready, delivered.
// Moving to Ready queues a pickup message when the customer agreed to WhatsApp (PDF p.2).

import { PageHeader, Button, Status } from '../../components/ui/primitives';
import { useToast } from '../../components/ui/forms';
import { CustomerLink } from '../../components/CustomerLink';
import { ORDER_FLOW, advanceOrder, useDb } from '../../data/store';
import { useAccess } from '../../hooks/useAccess';
import { fmtShort, today } from '../../lib/format';

const NEXT_LABEL = ['Send to lab', 'Start fitting', 'Mark ready', 'Mark delivered'] as const;

export function LensOrdersPage() {
  const s = useDb();
  const { can } = useAccess();
  const toast = useToast();
  const now = today();

  return (
    <>
      <PageHeader title="Lens orders" sub="Every pair from the lab order to delivery" />
      <div className="grid auto-cols-[minmax(200px,1fr)] grid-flow-col gap-3 overflow-x-auto pb-2 md:auto-cols-auto md:grid-flow-row md:grid-cols-5">
        {ORDER_FLOW.map((st, k) => {
          const items = s.orders.filter((o) => o.status === st);
          return (
            <section key={st} aria-label={`${st}, ${items.length} pairs`} className="rounded-2xl bg-col p-2.5">
              <h2 className="flex items-center justify-between px-1.5 pt-1 pb-2.5 text-[15px]">
                <Status label={st} />
                <span className="text-mute">{items.length}</span>
              </h2>
              {items.map((o) => {
                const late = st !== 'Delivered' && o.due < now;
                return (
                  <article key={o.id} className="mb-2 rounded-[10px] border border-line bg-white p-3">
                    <CustomerLink id={o.cust} />
                    <p className="mt-0.5">{o.item}</p>
                    <p className="text-[13px] text-mute">{o.lab}</p>
                    <p className="my-1.5 text-[13px]">
                      {late ? (
                        <span className="inline-flex rounded-full bg-badb px-2.5 py-0.5 font-semibold text-bad">Late, due {fmtShort(o.due)}</span>
                      ) : (
                        <span className="text-mute">Due {fmtShort(o.due)}</span>
                      )}
                    </p>
                    {k < 4 && (
                      <Button
                        small
                        className="w-full"
                        disabled={!can('orders', 2)}
                        onClick={() => {
                          const next = advanceOrder(o.id);
                          if (!next) return;
                          const queued = next === 'Ready' && s.wa.ready && s.customers.find((c) => c.id === o.cust)?.optIn;
                          toast.show(queued ? 'Order is ready. Pickup message queued.' : `Moved to ${next.toLowerCase()}`);
                        }}
                        aria-label={`${NEXT_LABEL[k]}: ${o.item}`}
                      >
                        {NEXT_LABEL[k]}
                      </Button>
                    )}
                  </article>
                );
              })}
              {!items.length && <p className="px-1.5 py-1 text-[13px] text-mute">None</p>}
            </section>
          );
        })}
      </div>
    </>
  );
}
