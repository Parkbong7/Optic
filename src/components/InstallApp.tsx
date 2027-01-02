// "Install app" offer for the sign-in screen and the side menu. Hidden once the app is installed
// or when the browser cannot install it.

import { useState } from 'react';
import { useInstall } from '../lib/install';

export function InstallApp({ variant }: { variant: 'light' | 'menu' | 'sheet' }) {
  const { state, install } = useInstall();
  const [steps, setSteps] = useState(false);
  if (state === 'installed' || state === 'unavailable') return null;
  const menu = variant === 'menu';
  const space = variant === 'sheet' ? 'mt-4' : 'mt-6';

  if (state === 'ios') {
    return (
      <p className={menu ? 'px-2 text-[13px] text-[#a9bbe2]' : `${space} text-[13px] text-mute`}>
        To install on this iPhone or iPad: tap <b>Share</b> in Safari, then <b>Add to Home Screen</b>.
      </p>
    );
  }
  // Android without an install offer: the button is still there, and shows how to do it from the browser's menu.
  const manual = state === 'android';
  const button = (
    <button
      type="button"
      aria-expanded={manual ? steps : undefined}
      onClick={() => (manual ? setSteps(!steps) : void install())}
      className={
        menu
          ? 'mb-2 flex min-h-11 w-full items-center gap-2 rounded-[9px] px-3 text-left font-semibold text-white hover:bg-navy2'
          : `${space} min-h-11 rounded-[9px] border border-line bg-white px-4 font-semibold text-blue hover:bg-blue2 max-sm:w-full`
      }
    >
      <span aria-hidden="true">⤓</span> Install app
    </button>
  );
  if (!manual || !steps) return button;
  return (
    <>
      {button}
      <div role="status" className={menu ? 'mb-2 px-2 text-[13px] text-[#a9bbe2]' : 'mt-2 text-[13px] text-mute'}>
        <p>
          In Chrome, tap <b>⋮</b> at the top right, then <b>Add to Home screen</b> or <b>Install app</b>.
        </p>
        <p className="mt-1">Already installed? Open Optical CRM from your phone's apps.</p>
      </div>
    </>
  );
}

/** On the "waiting for approval" screen: approval belongs to this browser, so point staff to the installed app. */
export function InstallTip() {
  const { state } = useInstall();
  if (state === 'installed') return null;
  return (
    <p className="mt-4 text-sm text-mute">
      {state === 'ready' || state === 'android'
        ? 'Install the app on this device first (Install app button on this page) and always open it from there.'
        : 'Always open the app the same way on this device, in the same browser.'}{' '}
      Another browser or a private window on the same device asks for approval again.
    </p>
  );
}
