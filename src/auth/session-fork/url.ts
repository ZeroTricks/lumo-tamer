/**
 * URL building for Proton's session-fork SSO flow.
 *
 * Ported from lumo-desktop's `browser_login.rs` (reserve/build-login-url half only;
 * that file also handles the deep-link callback and webview handoff, which don't
 * apply here since this flow polls instead - see authenticate.ts).
 */

/** Fork payload version requested of account: 12-byte IV, 'fork' as AES-GCM context. */
const PAYLOAD_VERSION = 3;

/**
 * Percent-encode everything outside the URL unreserved set.
 *
 * The payload rides in a fragment that account parses with `URLSearchParams`, which
 * decodes '+' to a space, so standard-alphabet base64 cannot be passed through raw.
 */
function percentEncode(value: string): string {
    let encoded = '';
    for (const byte of Buffer.from(value, 'utf8')) {
        const isUnreserved =
            (byte >= 0x41 && byte <= 0x5a) || // A-Z
            (byte >= 0x61 && byte <= 0x7a) || // a-z
            (byte >= 0x30 && byte <= 0x39) || // 0-9
            byte === 0x2d || byte === 0x5f || byte === 0x2e || byte === 0x7e; // - _ . ~
        encoded += isUnreserved
            ? String.fromCharCode(byte)
            : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
    }
    return encoded;
}

/**
 * Derive account's host from the Lumo API host.
 *
 * A fork produced against one environment cannot be redeemed by account on another.
 * QA environments live at `lumo.<env>.proton.black`, with account at
 * `account.<env>.proton.black`, so any depth of subdomain under `proton.black` is accepted.
 */
export function accountUrlFor(lumoUrl: string): string {
    const url = new URL(lumoUrl);
    const host = url.host;

    const domain = host.startsWith('lumo.') ? host.slice('lumo.'.length) : undefined;
    if (!domain) {
        throw new Error(`expected a 'lumo.' host in lumoUrl, got '${host}'`);
    }

    if (domain === 'proton.me' || domain === 'proton.black' || domain === 'proton.dev') {
        return `https://account.${domain}`;
    }
    if (domain.endsWith('.proton.black')) {
        return `https://account.${domain}`;
    }
    throw new Error(`unknown Proton environment '${domain}'`);
}

export interface ForkPayloadParams {
    userCode: string;
    /** Raw (undecoded) symmetric key shared with the fork; encoded here as standard base64. */
    key: Uint8Array;
    childClientID: string;
}

/**
 * Build the `0:<userCode>:<base64 key>:<childClientID>` payload shared by both entry
 * points into this fork: it rides percent-encoded in the browser sign-in URL's
 * fragment (buildLoginUrl), and verbatim (no URL, no encoding) in the QR code meant
 * for Proton's own "sign in with another device" scanner (see
 * WebClients' packages/account/signInWithAnotherDevice/qrCodePayload.ts).
 */
function buildForkPayload({ userCode, key, childClientID }: ForkPayloadParams): string {
    // Account splits the payload on ':' by position, so an extra ':' would move the key field.
    if (userCode.includes(':') || childClientID.includes(':')) {
        throw new Error("sign-in payload fields must not contain ':'");
    }

    const encodedKey = Buffer.from(key).toString('base64');
    return `0:${userCode}:${encodedKey}:${childClientID}`;
}

export interface BuildLoginUrlParams extends ForkPayloadParams {
    accountUrl: string;
}

/**
 * Build the browser sign-in URL, which carries the user code and the encryption key.
 *
 * `account/desktop/login?app=<product>&pv=3#payload=0:<userCode>:<key>:<childClientID>`
 *
 * No `redirectUrl`: this flow polls for the deposited fork instead of waiting for a
 * callback (see authenticate.ts), so account can just show its own "you're signed in" page.
 */
export function buildLoginUrl({ accountUrl, userCode, key, childClientID }: BuildLoginUrlParams): string {
    const app = childClientID.split('-')[1];
    if (!app) {
        throw new Error(`childClientID '${childClientID}' is not <platform>-<product>`);
    }

    const payload = buildForkPayload({ userCode, key, childClientID });
    return `${accountUrl.replace(/\/+$/, '')}/desktop/login?app=${app}&pv=${PAYLOAD_VERSION}#payload=${percentEncode(payload)}`;
}

/**
 * Build the raw QR payload for Proton's "sign in with another device" scanner
 * Proton Mail on mobile > "Settings" > "Sign in on
 * another device" - reached from an already-signed-in app, since that app is the
 * one approving the new device) - NOT a generic camera/QR app, which would just
 * try to open this as a URL and fail. Points at the same reserved fork as
 * buildLoginUrl, so either path completes the same sign-in.
 *
 * Unlike buildLoginUrl, there is no `pv` to request here (no URL, no query string),
 * so the Proton app may deposit the payload in a different encrypted format (see
 * decryptForkPayload's version fallback in session-keys.ts).
 */
export function buildAnotherDeviceQrPayload(params: ForkPayloadParams): string {
    return buildForkPayload(params);
}
