import { describe, expect, it } from 'vitest';
import { isUpiId, qrPath, upiLink } from './upi';

describe('UPI QR', () => {
  it('knows a UPI ID from an email or a phone number', () => {
    for (const ok of ['shop@okhdfcbank', '9876543210@ybl', 'paytm.s1ab2c@pty', 'my-shop_1@axl']) expect(isUpiId(ok)).toBe(true);
    for (const bad of ['', 'shop', '9876543210', 'shop@gmail.com', 'a b@ybl', 'shop@', 'shop@ybl&am=1']) expect(isUpiId(bad)).toBe(false);
  });

  it('builds the payment link with the exact amount', () => {
    expect(upiLink({ vpa: 'shop@ybl', name: 'Shifa & Sons', amt: 1250.5, note: 'INV/26-27/0004' })).toBe(
      'upi://pay?pa=shop@ybl&pn=Shifa%20%26%20Sons&am=1250.50&cu=INR&tn=INV-26-27-0004',
    );
    expect(upiLink({ vpa: 'shop@ybl', name: 'Shop' })).toBe('upi://pay?pa=shop@ybl&pn=Shop&cu=INR');
  });

  it('draws a square code', () => {
    const q = qrPath('upi://pay?pa=shop@ybl');
    expect(q.size).toBeGreaterThanOrEqual(21);
    expect(q.d.startsWith('M0 0h1v1h-1z')).toBe(true);
  });
});
