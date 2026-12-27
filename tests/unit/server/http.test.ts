import { describe, expect, it } from 'vitest';
import { DEFAULT_MAX_BODY_BYTES, readJsonBody, safeRedirectPath } from '@/lib/server/http';

describe('readJsonBody', () => {
  it('parses a valid JSON object', async () => {
    const req = new Request('https://vega.example/api/orders', {
      method: 'POST',
      body: JSON.stringify({ hello: 'world' }),
    });
    const result = await readJsonBody<{ hello: string }>(req);
    expect(result).toEqual({ ok: true, data: { hello: 'world' } });
  });

  it('rejects an oversized content-length header with 413 before reading', async () => {
    const req = new Request('https://vega.example/api/orders', {
      method: 'POST',
      headers: { 'content-length': String(DEFAULT_MAX_BODY_BYTES + 1) },
      body: '{}',
    });
    const result = await readJsonBody(req);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(413);
    }
  });

  it('rejects a streamed body over the cap with 413 even without content-length', async () => {
    const big = 'x'.repeat(DEFAULT_MAX_BODY_BYTES + 16);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(big));
        controller.close();
      },
    });
    const req = new Request('https://vega.example/api/orders', {
      method: 'POST',
      body: stream,
      duplex: 'half',
    } as RequestInit);
    const result = await readJsonBody(req);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(413);
    }
  });

  it('rejects arrays, empty bodies and malformed JSON', async () => {
    const arrayReq = new Request('https://vega.example/api/orders', {
      method: 'POST',
      body: '[1,2,3]',
    });
    const arr = await readJsonBody(arrayReq);
    expect(arr.ok).toBe(false);

    const emptyReq = new Request('https://vega.example/api/orders', { method: 'POST', body: '' });
    const empty = await readJsonBody(emptyReq);
    expect(empty.ok).toBe(false);

    const badReq = new Request('https://vega.example/api/orders', { method: 'POST', body: '{nope' });
    const bad = await readJsonBody(badReq);
    expect(bad.ok).toBe(false);
  });
});

describe('safeRedirectPath extra cases', () => {
  it('rejects protocol-relative, backslash and external targets', () => {
    expect(safeRedirectPath('//evil.com', '/admin')).toBe('/admin');
    expect(safeRedirectPath('https://evil.com/admin', '/admin')).toBe('/admin');
    expect(safeRedirectPath('\\evil.com', '/admin')).toBe('/admin');
    expect(safeRedirectPath('/kds', '/admin')).toBe('/kds');
  });

  it('rejects dot segments that normalize to a protocol-relative address', () => {
    for (const raw of ['/.//evil.com', '/..//evil.com', '/a/..//evil.com', '/%2e//evil.com', '/%2e%2e//evil.com']) {
      expect(safeRedirectPath(raw, '/admin'), raw).toBe('/admin');
    }
  });

  it('rejects tabs and newlines that a URL parser would strip', () => {
    for (const encoded of ['/%09/evil.com', '/%0A/evil.com', '/%0D/evil.com', '%09//evil.com', '/%00/evil.com']) {
      expect(safeRedirectPath(decodeURIComponent(encoded), '/admin'), encoded).toBe('/admin');
    }
  });

  it('never leaves the application when the value is still encoded', () => {
    for (const raw of ['/%09/evil.com', '/%0A/evil.com', '/%5Cevil.com']) {
      const target = new URL(safeRedirectPath(raw, '/admin'), 'https://vega.example');
      expect(target.origin, raw).toBe('https://vega.example');
    }
  });

  it('returns only the normalized path, query and hash', () => {
    expect(safeRedirectPath('/kds/../admin?tab=1#top', '/kds')).toBe('/admin?tab=1#top');
  });
});
