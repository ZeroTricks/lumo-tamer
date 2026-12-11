/**
 * Unit tests for session-fork URL building (src/auth/session-fork/url.ts)
 *
 * Mirrors the edge cases lumo-desktop's Rust reference (browser_login.rs) tests for
 * the same logic: fragment percent-encoding, the ':'-field-injection guard, and the
 * lumo.* -> account.* host mapping.
 */
import { describe, it, expect } from 'vitest';
import { accountUrlFor, buildLoginUrl, buildAnotherDeviceQrPayload } from '../../src/auth/session-fork/url.js';

describe('accountUrlFor', () => {
  it('maps production and known environments', () => {
    expect(accountUrlFor('https://lumo.proton.me')).toBe('https://account.proton.me');
    expect(accountUrlFor('https://lumo.proton.black')).toBe('https://account.proton.black');
    expect(accountUrlFor('https://lumo.proton.dev')).toBe('https://account.proton.dev');
  });

  it('maps QA environment subdomains under proton.black', () => {
    expect(accountUrlFor('https://lumo.brandt.proton.black')).toBe('https://account.brandt.proton.black');
  });

  it('rejects hosts without a lumo. prefix or an unknown environment', () => {
    expect(() => accountUrlFor('https://example.com')).toThrow();
    expect(() => accountUrlFor('https://lumo.example.com')).toThrow();
    expect(() => accountUrlFor('https://lumo.proton.black.example.com')).toThrow();
  });
});

describe('buildLoginUrl', () => {
  const base = {
    accountUrl: 'https://account.proton.me',
    userCode: 'ABCD2345',
    childClientID: 'web-lumo',
  };

  it('percent-encodes the payload fragment, including bytes that base64 would otherwise mangle', () => {
    // 0xFF 0xFE is "//4=" in standard base64, which URLSearchParams would decode wrongly.
    const url = buildLoginUrl({ ...base, key: new Uint8Array([0xff, 0xfe]) });
    const payload = url.split('#payload=')[1];

    expect(payload.startsWith('0%3AABCD2345%3A')).toBe(true);
    expect(payload).toContain('%2F%2F4%3D');
    expect(payload.endsWith('%3Aweb-lumo')).toBe(true);
  });

  it('puts app/pv in the query string and nothing sensitive there', () => {
    const url = buildLoginUrl({ ...base, key: new Uint8Array(32) });
    const [query] = url.split('#');

    expect(query).toBe('https://account.proton.me/desktop/login?app=lumo&pv=3');
  });

  it('rejects a userCode or childClientID containing \':\', which would shift the payload', () => {
    expect(() => buildLoginUrl({ ...base, key: new Uint8Array(32), userCode: 'AB:CD' })).toThrow();
    expect(() => buildLoginUrl({ ...base, key: new Uint8Array(32), childClientID: 'web-lumo:x' })).toThrow();
  });

  it('rejects a childClientID that is not <platform>-<product>', () => {
    expect(() => buildLoginUrl({ ...base, key: new Uint8Array(32), childClientID: 'lumo' })).toThrow();
  });
});

describe('buildAnotherDeviceQrPayload', () => {
  const base = { userCode: 'ABCD2345', childClientID: 'web-lumo' };

  it('matches the raw (un-percent-encoded, no URL) payload format WebClients\' QR scanner expects', () => {
    const payload = buildAnotherDeviceQrPayload({ ...base, key: new Uint8Array([0xff, 0xfe]) });

    // Raw standard base64 ("+", "/", "="), not base64url and not percent-encoded -
    // there's no URL/query-string here to need either.
    expect(payload).toBe('0:ABCD2345://4=:web-lumo');
  });

  it('is the same payload buildLoginUrl percent-encodes into its fragment - same fork, two entry points', () => {
    const key = new Uint8Array(32);
    const qrPayload = buildAnotherDeviceQrPayload({ ...base, key });
    const url = buildLoginUrl({ ...base, key, accountUrl: 'https://account.proton.me' });
    const encodedFragment = url.split('#payload=')[1];

    expect(decodeURIComponent(encodedFragment)).toBe(qrPayload);
  });

  it('rejects a userCode or childClientID containing \':\'', () => {
    expect(() => buildAnotherDeviceQrPayload({ ...base, key: new Uint8Array(32), userCode: 'AB:CD' })).toThrow();
  });
});
