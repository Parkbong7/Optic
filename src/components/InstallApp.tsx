// "Install app" offer for the sign-in screen and the side menu. Hidden once the app is installed
// or when the browser cannot install it.

import { useInstall } from '../lib/install';

export function InstallApp({ variant }: { variant: 'light' | 'menu' }) {
  const { state, install } = useInstall();
  if (state === 'installed' || state === 'unavailable') return null;
  const menu = variant === 'menu';

  if (state === 'ios') {
    return (
      <p className={menu ? 'px-2 text-[13px] text-[#a9bbe2]' : 'mt-6 text-[13px] text-mute'}>
        To install on this iPhone or iPad: tap <b>Share</b> in Safari, then <b>Add to Home Screen</b>.
      </p>
    );
  }
  return (
    <button
      type="button"
      onClick={() => void install()}
      className={
        menu
          ? 'mb-2 flex min-h-11 w-full items-center gap-2 rounded-[9px] px-3 text-left font-semibold text-white hover:bg-navy2'
          : 'mt-6 min-h-11 rounded-[9px] border border-line bg-white px-4 font-semibold text-blue hover:bg-blue2'
      }
    >
      <span aria-hidden="true">⤓</span> Install app
    </button>
  );
}

/** On the "waiting for approval" screen: approval belongs to this browser, so point staff to the installed app. */
export function InstallTip() {
  const { state } = useInstall();
  if (state === 'installed') return null;
  return (
    <p className="mt-4 text-sm text-mute">
      {state === 'ready'
        ? 'Install the app on this device first (button below) and always open it from there.'
        : 'Always open the app the same way on this device, in the same browser.'}{' '}
      Another browser or a private window on the same device asks for approval again.
    </p>
  );
}
