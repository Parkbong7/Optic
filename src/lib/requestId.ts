/**
 * A random ID for one user action, such as one opening of the "Create order" form. The server uses
 * it as the record's ID, so the same action sent twice (double click, slow network) saves once.
 */
export const newRequestId = (): string =>
  [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');
