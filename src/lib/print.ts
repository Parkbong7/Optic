// Printing from phones. A web app cannot reach a Wi-Fi printer itself, and printing the page does not
// work on every phone, so the A4 PDF is handed to the phone's share menu, which has Print and the printer's own app.

import { isAndroid, isIos } from './install';

const pdfFile = (bytes: Uint8Array, name: string) => new File([bytes as BlobPart], name, { type: 'application/pdf' });

/** True on phones and tablets that can share a PDF. Computers, and browsers that cannot, print the page. */
export function printsByShare(): boolean {
  if (!isAndroid() && !isIos()) return false;
  try {
    return navigator.canShare?.({ files: [pdfFile(new Uint8Array([37]), 'a.pdf')] }) === true;
  } catch {
    return false;
  }
}

/** Opens the share menu with the PDF. Closing it is not an error; if the phone refuses, the page is printed instead. */
export async function sharePdf(bytes: Uint8Array, name: string): Promise<void> {
  try {
    await navigator.share({ files: [pdfFile(bytes, name)] });
  } catch (e) {
    if ((e as { name?: string }).name !== 'AbortError') window.print();
  }
}
