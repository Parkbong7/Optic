// What the shop sees of its Optimize CRM plan: a card on screens the plan does not include,
// and a banner when the subscription is paused or today's WhatsApp messages are nearly used up.

import { Icon } from './ui/Icon';
import { FEATURE_LABEL, dailyMeter, isPaused, whatsappOff, type PlanFeature } from '../lib/plan';
import type { DbState } from '../types';

/** Shown in place of a screen or section that is not in the shop's plan. */
export function PlanLocked({ s, feature }: { s: DbState; feature: PlanFeature }) {
  return (
    <div className="mx-auto max-w-md py-12 text-center">
      <span className="mx-auto mb-4 grid size-14 place-items-center rounded-full bg-blue2 text-blue">
        <Icon name="lock" className="size-6" />
      </span>
      <h2 className="mb-2">{FEATURE_LABEL[feature]} is not in your plan</h2>
      <p className="text-mute">
        Your shop is on the {s.plan?.name || 'current'} plan. {FEATURE_LABEL[feature]} comes with the Standard and Pro plans.
        Contact Optimize to upgrade.
      </p>
    </div>
  );
}

/** Small tag beside a menu item the plan does not include. */
export function PlanTag() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-1.5 text-[11px] font-bold">
      <Icon name="lock" className="size-3" /> Upgrade
    </span>
  );
}

/** Banner at the top of every screen when the subscription is paused, WhatsApp is off or messages are nearly used up. */
export function PlanBanner({ s }: { s: DbState }) {
  if (isPaused(s.plan)) {
    return (
      <div role="alert" className="mb-4 rounded-xl border border-[#f3c2bd] bg-[#fde8e6] px-4 py-3 text-[#b42318]">
        <b>Your Optimize CRM subscription is paused.</b> WhatsApp messages are not being sent. Your records are safe. Contact Optimize
        to restart it.
      </div>
    );
  }
  if (whatsappOff(s.plan)) {
    return (
      <div role="status" className="mb-4 rounded-xl border border-[#f0d9a8] bg-[#fdf0d5] px-4 py-3 text-[#8f5200]">
        <b>WhatsApp messages are switched off.</b> Bills, reminders and replies are not sent on WhatsApp. Everything else works as usual.
        Contact Optimize to switch them on.
      </div>
    );
  }
  const m = dailyMeter(s.plan, s.usage);
  if (!m || m.limit === 0 || m.used < m.limit * 0.8) return null;
  const full = m.used >= m.limit;
  return (
    <div role="status" className="mb-4 rounded-xl border border-[#f0d9a8] bg-[#fdf0d5] px-4 py-3 text-[#8f5200]">
      <b>
        WhatsApp: {Math.min(m.used, m.limit)} of {m.limit} messages used today.
      </b>{' '}
      {full
        ? 'Bills and glasses-ready messages will not go out on WhatsApp until tomorrow. Contact Optimize for a top-up.'
        : 'Bills and glasses-ready messages stop for the day at the limit.'}
    </div>
  );
}
