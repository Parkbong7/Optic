// UPI payment QR codes: the standard upi://pay link that every UPI app reads, drawn on this device.
// The code only fills in the shop's UPI ID and the amount. It cannot tell us that the money came.

import qrcode from 'qrcode-generator';

/** name@handle. An email address is refused: a UPI handle has no dot. */
export const isUpiId = (v: string): boolean => /^[a-z0-9._-]{2,}@[a-z][a-z0-9]{1,63}$/i.test(v);

export function upiLink(p: { vpa: string; name: string; amt?: number; note?: string }): string {
  // Some UPI apps do not read "+" as a space, or an encoded "@" in the ID.
  const parts = [`pa=${p.vpa}`, `pn=${encodeURIComponent(p.name)}`];
  if (p.amt !== undefined) parts.push(`am=${p.amt.toFixed(2)}`);
  parts.push('cu=INR');
  if (p.note) parts.push(`tn=${encodeURIComponent(p.note.replace(/[^a-z0-9 -]/gi, '-').slice(0, 50))}`);
  return `upi://pay?${parts.join('&')}`;
}

/** The dark squares of the QR code as one SVG path, one unit a square, with the size of a side. */
export function qrPath(text: string): { size: number; d: string } {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const size = qr.getModuleCount();
  let d = '';
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (qr.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  return { size, d };
}
