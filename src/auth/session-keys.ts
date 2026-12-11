/**
 * Session key management
 *
 * Decrypts the persisted session blob to extract the mailbox password,
 * which is needed to decrypt PGP private keys for master key access.
 */

import { importKey, decryptData } from '@proton/crypto/lib/subtle/aesGcm';
import { logger } from '../app/logger.js';
import type { PersistedSessionData, DecryptedSessionBlob } from '../lumo-client/types.js';

/**
 * Decode base64 to Uint8Array
 */
function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
    return new Uint8Array(Buffer.from(b64, 'base64')) as Uint8Array<ArrayBuffer>;
}

/**
 * Encode string to UTF-8 bytes
 */
function stringToBytes(str: string): Uint8Array<ArrayBuffer> {
    return new TextEncoder().encode(str) as Uint8Array<ArrayBuffer>;
}

/**
 * Decrypt a base64 AES-GCM fork payload for a given ForkPayloadVersion, matching
 * WebClients' getForkDecryptedBlobData: version 3 uses the standard 12-byte IV with
 * additional data bound to "fork"; versions 1/2 use the legacy 16-byte IV, with
 * "fork" additional data only for version 2 (version 1 uses none).
 */
async function decryptForkBlob<T>(key: Uint8Array<ArrayBuffer>, blob: string, payloadVersion: 1 | 2 | 3): Promise<T> {
    const cryptoKey = await importKey(key);
    const blobBytes = base64ToBytes(blob);
    const with16ByteIV = payloadVersion !== 3;
    const additionalData = payloadVersion === 1 ? undefined : stringToBytes('fork');
    const decryptedBytes = await decryptData(cryptoKey, blobBytes, additionalData, with16ByteIV);
    const decryptedJson = new TextDecoder().decode(decryptedBytes);
    return JSON.parse(decryptedJson) as T;
}

/**
 * Decrypt a session-fork payload.
 *
 * The two ways to complete a session-fork sign-in deposit the payload in different
 * encrypted formats: signing in via the printed URL requests payload version 3
 * explicitly, but scanning the QR with Proton's own "sign in with another device"
 * feature has no URL/query string to request a version with, and WebClients hardcodes
 * that path to version 1 (see session-fork/url.ts's buildAnotherDeviceQrPayload).
 * The pulled fork response carries no version field, so this tries versions in the
 * order we expect to actually see them rather than guessing from context.
 *
 * @param payload - Base64 `Payload` field from a pulled fork
 * @param key - The symmetric key generated for this fork (see session-fork/authenticate.ts)
 */
export async function decryptForkPayload(payload: string, key: Uint8Array<ArrayBuffer>): Promise<{ keyPassword: string }> {
    let lastError: unknown;

    for (const payloadVersion of [3, 1, 2] as const) {
        try {
            const decrypted = await decryptForkBlob<{ keyPassword?: string }>(key, payload, payloadVersion);
            if (decrypted.keyPassword) {
                return { keyPassword: decrypted.keyPassword };
            }
            lastError = new Error('Decrypted fork payload missing keyPassword');
        } catch (error) {
            lastError = error;
        }
    }

    logger.error({ error: lastError }, 'Failed to decrypt fork payload');
    throw lastError instanceof Error ? lastError : new Error('Failed to decrypt fork payload');
}

/**
 * Decrypt the persisted session blob using the ClientKey
 *
 * The blob contains the encrypted mailbox password (keyPassword) which
 * is needed to decrypt the user's PGP private keys.
 *
 * @param session - Persisted session data including blob and clientKey
 * @returns Decrypted session blob with keyPassword
 */
export async function decryptPersistedSession(
    session: PersistedSessionData
): Promise<DecryptedSessionBlob> {
    if (!session.blob) {
        throw new Error('Session has no encrypted blob');
    }
    if (!session.clientKey) {
        throw new Error('Session has no clientKey - cannot decrypt');
    }

    try {
        // Import the ClientKey
        const clientKeyBytes = base64ToBytes(session.clientKey);
        logger.debug({ clientKeyLength: clientKeyBytes.length }, 'ClientKey decoded');
        const cryptoKey = await importKey(clientKeyBytes);

        // Decode the blob
        const blobBytes = base64ToBytes(session.blob);
        logger.debug({
            blobLength: blobBytes.length,
            payloadVersion: session.payloadVersion,
        }, 'Blob decoded');

        // Versions 1/2 use a non-standard 16-byte IV; version 3 uses the
        // standard 12-byte IV. Versions 2 and 3 bind the ciphertext to the
        // 'session' additional data; version 1 uses none.
        const with16ByteIV = session.payloadVersion !== 3;
        let additionalData: Uint8Array<ArrayBuffer> | undefined;
        if (session.payloadVersion === 2 || session.payloadVersion === 3) {
            additionalData = stringToBytes('session');
        }

        // Try decryption with and without additional data if version 1 fails
        let decryptedBytes: Uint8Array;
        try {
            decryptedBytes = await decryptData(cryptoKey, blobBytes, additionalData, with16ByteIV);
        } catch (firstError) {
            // If version 1 (no additional data) failed, try with version 2 format
            if (session.payloadVersion === 1) {
                logger.debug('Version 1 decryption failed, trying version 2 format');
                try {
                    decryptedBytes = await decryptData(cryptoKey, blobBytes, stringToBytes('session'), with16ByteIV);
                } catch {
                    // Re-throw original error
                    throw firstError;
                }
            } else {
                throw firstError;
            }
        }

        const decryptedJson = new TextDecoder().decode(decryptedBytes);
        const decryptedBlob = JSON.parse(decryptedJson) as DecryptedSessionBlob;

        // Validate
        if (!decryptedBlob.keyPassword) {
            throw new Error('Decrypted blob missing keyPassword');
        }

        logger.info({
            type: decryptedBlob.type,
            hasOfflineKey: !!decryptedBlob.offlineKeyPassword,
        }, 'Successfully decrypted persisted session');

        return decryptedBlob;
    } catch (error) {
        logger.error({ error }, 'Failed to decrypt persisted session');
        throw error;
    }
}

