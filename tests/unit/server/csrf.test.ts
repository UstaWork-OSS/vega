import { describe, expect, it } from 'vitest';
import { isSameOrigin } from '@/lib/server/csrf';

describe('isSameOrigin', () => {
  it('accepts matching Origin or Referer against allowed origin or Host', () => {
    const reqWithOrigin = new Request('https://vega.example/api/orders', {
      method: 'POST',
      headers: { origin: 'https://vega.example' },
    });
    expect(isSameOrigin(reqWithOrigin, 'https://vega.example')).toBe(true);

    const reqWithReferer = new Request('http://localhost:3000/api/orders', {
      method: 'POST',
      headers: {
        referer: 'http://localhost:3000/t/T01',
        host: 'localhost:3000',
      },
    });
    expect(isSameOrigin(reqWithReferer, 'https://other.example')).toBe(true);
  });

  it('rejects missing Origin/Referer and cross-origin requests', () => {
    const noHeaders = new Request('https://vega.example/api/orders', { method: 'POST' });
    expect(isSameOrigin(noHeaders, 'https://vega.example')).toBe(false);

    const crossOrigin = new Request('https://vega.example/api/orders', {
      method: 'POST',
      headers: {
        origin: 'https://attacker.example',
        host: 'vega.example',
      },
    });
    expect(isSameOrigin(crossOrigin, 'https://vega.example')).toBe(false);
  });
});
