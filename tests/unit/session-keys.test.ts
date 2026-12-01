/**
 * Unit tests for persisted session blob decryption (src/auth/session-keys.ts)
 *
 * Covers payloadVersion 1 (legacy, 16-byte IV, no AAD), 2 (16-byte IV,
 * 'session' AAD) and 3 (current Proton format: standard 12-byte IV,
 * 'session' AAD).
 */
import { describe, it, expect } from 'vitest';
import { importKey, generateKey, encryptData, encryptDataWith16ByteIV } from '@proton/crypto/lib/subtle/aesGcm';
import { decryptPersistedSession, decryptForkPayload } from '../../src/auth/session-keys.js';
import type { PersistedSessionData } from '../../src/lumo-client/types.js';

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

function stringToBytes(str: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(str) as Uint8Array<ArrayBuffer>;
}

const baseSession: Omit<PersistedSessionData, 'blob' | 'payloadVersion' | 'clientKey'> = {
  localID: 1,
  UserID: 'user-1',
  UID: 'uid-1',
  persistedAt: Date.now(),
};

describe('decryptPersistedSession', () => {
  it('decrypts payloadVersion 3 blobs (standard 12-byte IV, "session" AAD)', async () => {
    const keyBytes = generateKey();
    const cryptoKey = await importKey(keyBytes);
    const payload = JSON.stringify({ keyPassword: 'secret-key-password', type: 1 });

    const encrypted = await encryptData(cryptoKey, stringToBytes(payload), stringToBytes('session'));

    const session: PersistedSessionData = {
      ...baseSession,
      blob: toBase64(encrypted),
      payloadVersion: 3,
      clientKey: toBase64(keyBytes),
    };

    const result = await decryptPersistedSession(session);
    expect(result.keyPassword).toBe('secret-key-password');
  });

  it('decrypts payloadVersion 2 blobs (16-byte IV, "session" AAD)', async () => {
    const keyBytes = generateKey();
    const cryptoKey = await importKey(keyBytes);
    const payload = JSON.stringify({ keyPassword: 'secret-key-password-v2', type: 1 });

    const encrypted = await encryptDataWith16ByteIV(cryptoKey, stringToBytes(payload), stringToBytes('session'));

    const session: PersistedSessionData = {
      ...baseSession,
      blob: toBase64(encrypted),
      payloadVersion: 2,
      clientKey: toBase64(keyBytes),
    };

    const result = await decryptPersistedSession(session);
    expect(result.keyPassword).toBe('secret-key-password-v2');
  });

  it('decrypts payloadVersion 1 blobs (16-byte IV, no AAD)', async () => {
    const keyBytes = generateKey();
    const cryptoKey = await importKey(keyBytes);
    const payload = JSON.stringify({ keyPassword: 'secret-key-password-v1', type: 1 });

    const encrypted = await encryptDataWith16ByteIV(cryptoKey, stringToBytes(payload), undefined);

    const session: PersistedSessionData = {
      ...baseSession,
      blob: toBase64(encrypted),
      payloadVersion: 1,
      clientKey: toBase64(keyBytes),
    };

    const result = await decryptPersistedSession(session);
    expect(result.keyPassword).toBe('secret-key-password-v1');
  });

  it('rejects a version 3 blob decrypted with the wrong IV length / AAD', async () => {
    const keyBytes = generateKey();
    const cryptoKey = await importKey(keyBytes);
    const payload = JSON.stringify({ keyPassword: 'secret', type: 1 });

    // Simulate a corrupted/mismatched blob by encrypting with the legacy
    // 16-byte IV scheme but tagging it as payloadVersion 3.
    const encrypted = await encryptDataWith16ByteIV(cryptoKey, stringToBytes(payload), undefined);

    const session: PersistedSessionData = {
      ...baseSession,
      blob: toBase64(encrypted),
      payloadVersion: 3,
      clientKey: toBase64(keyBytes),
    };

    await expect(decryptPersistedSession(session)).rejects.toThrow();
  });
});

describe('decryptForkPayload', () => {
  it('decrypts a session-fork payload (12-byte IV, "fork" AAD)', async () => {
    const keyBytes = generateKey();
    const cryptoKey = await importKey(keyBytes);
    const payload = JSON.stringify({ keyPassword: 'forked-key-password', type: 'default' });

    const encrypted = await encryptData(cryptoKey, stringToBytes(payload), stringToBytes('fork'));

    const result = await decryptForkPayload(toBase64(encrypted), keyBytes);
    expect(result.keyPassword).toBe('forked-key-password');
  });

  it('rejects a payload encrypted with the wrong additional data', async () => {
    const keyBytes = generateKey();
    const cryptoKey = await importKey(keyBytes);
    const payload = JSON.stringify({ keyPassword: 'forked-key-password', type: 'default' });

    // Encrypted with 'session' AAD instead of 'fork' - should fail GCM tag verification.
    const encrypted = await encryptData(cryptoKey, stringToBytes(payload), stringToBytes('session'));

    await expect(decryptForkPayload(toBase64(encrypted), keyBytes)).rejects.toThrow();
  });

  it('rejects a decrypted payload missing keyPassword', async () => {
    const keyBytes = generateKey();
    const cryptoKey = await importKey(keyBytes);
    const payload = JSON.stringify({ type: 'default' });

    const encrypted = await encryptData(cryptoKey, stringToBytes(payload), stringToBytes('fork'));

    await expect(decryptForkPayload(toBase64(encrypted), keyBytes)).rejects.toThrow();
  });

  it('falls back to payload version 1 (16-byte IV, no AAD) - the format Proton\'s "sign in with another device" scan deposits', async () => {
    const keyBytes = generateKey();
    const cryptoKey = await importKey(keyBytes);
    const payload = JSON.stringify({ keyPassword: 'forked-key-password-v1', type: 'default' });

    const encrypted = await encryptDataWith16ByteIV(cryptoKey, stringToBytes(payload), undefined);

    const result = await decryptForkPayload(toBase64(encrypted), keyBytes);
    expect(result.keyPassword).toBe('forked-key-password-v1');
  });

  it('falls back to payload version 2 (16-byte IV, "fork" AAD)', async () => {
    const keyBytes = generateKey();
    const cryptoKey = await importKey(keyBytes);
    const payload = JSON.stringify({ keyPassword: 'forked-key-password-v2', type: 'default' });

    const encrypted = await encryptDataWith16ByteIV(cryptoKey, stringToBytes(payload), stringToBytes('fork'));

    const result = await decryptForkPayload(toBase64(encrypted), keyBytes);
    expect(result.keyPassword).toBe('forked-key-password-v2');
  });
});
