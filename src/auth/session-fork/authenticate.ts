/**
 * Session-fork Authentication Entry Point
 *
 * Signs in via Proton's session-fork SSO mechanism (the same rail account.proton.me
 * uses to hand a session to Mail/Calendar/Drive/Pass/Lumo, etc.): reserve a fork,
 * send the user to account.proton.me in their own browser, then poll for the
 * deposited session instead of waiting for a redirect/callback. That makes it work
 * headless and over SSH - no running browser or inbound network reachability needed
 * on this machine. See docs/authentication.md and extra-docs/ for background.
 *
 * Used by CLI (tamer auth) for the session-fork authentication method.
 */

import { randomBytes } from 'crypto';
import qrcodeTerminal from 'qrcode-terminal';
import { authConfig, getConversationsConfig } from '../../app/config.js';
import { resolveProjectPath } from '../../app/paths.js';
import { logger } from '../../app/logger.js';
import { print } from '../../app/terminal.js';
import { PROTON_URLS } from '../../app/urls.js';
import { accountUrlFor, buildLoginUrl, buildAnotherDeviceQrPayload } from './url.js';
import { reserveFork, pullFork } from './protocol.js';
import { fetchUserKeys, fetchMasterKeys } from './keys.js';
import { decryptForkPayload } from '../session-keys.js';
import { writeVault, type VaultKeyConfig } from '../vault/index.js';
import type { StoredTokens } from '../types.js';

export interface SessionForkAuthResult {
    tokens: StoredTokens;
    warnings: string[];
}

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Poll until the fork is deposited, matching Proton's own Pass CLI
 * (pass/src/auth/web_login.rs): fixed interval, bounded attempts, and a
 * separate (tighter) bound on consecutive transport/HTTP errors so a real
 * outage is distinguished from "not signed in yet".
 */
async function pollForFork(selector: string): Promise<Awaited<ReturnType<typeof pullFork>>> {
    const { pollIntervalSeconds, maxPollAttempts, maxConsecutiveFailures } = authConfig.sessionFork;

    let consecutiveFailures = 0;

    for (let attempt = 1; attempt <= maxPollAttempts; attempt++) {
        let result: Awaited<ReturnType<typeof pullFork>>;
        try {
            result = await pullFork(selector);
            consecutiveFailures = 0;
        } catch (error) {
            consecutiveFailures++;
            logger.warn({ error, consecutiveFailures }, 'Polling attempt failed');
            if (consecutiveFailures >= maxConsecutiveFailures) {
                throw new Error(`Failed to poll session fork after ${maxConsecutiveFailures} consecutive failures`);
            }
            await sleep(pollIntervalSeconds * 1000);
            continue;
        }

        if (result) {
            return result;
        }

        if (attempt < maxPollAttempts) {
            await sleep(pollIntervalSeconds * 1000);
        }
    }

    throw new Error(
        `Sign-in timed out after ${authConfig.sessionFork.pollIntervalSeconds * authConfig.sessionFork.maxPollAttempts} seconds`
    );
}

function printLoginPrompt(loginUrl: string, qrPayload: string): void {
    print('\nOpen this URL in a browser (on this device or any other) to sign in:\n');
    print(loginUrl);

    if (authConfig.sessionFork.showQrCode) {
        print(
            '\nOr, scan this QR code from WITHIN Proton Mail on your phone: "Settings" > "Sign in on another device".\nDo NOT scan it with a regular camera/QR app.\n'
        );
        qrcodeTerminal.generate(qrPayload, { small: true }, qr => print(qr));
    }

    print('\nWaiting for sign-in to complete...');
}

export async function runSessionForkAuthentication(): Promise<SessionForkAuthResult> {
    const warnings: string[] = [];
    const { childClientID } = authConfig.sessionFork;

    const { selector, userCode } = await reserveFork();
    const key = randomBytes(32);
    const accountUrl = accountUrlFor(PROTON_URLS.LUMO_BASE);
    const loginUrl = buildLoginUrl({ accountUrl, userCode, key, childClientID });
    const qrPayload = buildAnotherDeviceQrPayload({ userCode, key, childClientID });

    printLoginPrompt(loginUrl, qrPayload);

    const fork = await pollForFork(selector);
    if (!fork) {
        throw new Error('Sign-in did not complete');
    }

    logger.info({ uid: fork.UID.slice(0, 8) + '...', scopes: fork.Scopes }, 'Session fork pulled');

    const { keyPassword } = await decryptForkPayload(fork.Payload, key);

    const syncEnabled = getConversationsConfig().enableSync;
    let userKeys: StoredTokens['userKeys'];
    let masterKeys: StoredTokens['masterKeys'];

    if (syncEnabled) {
        userKeys = await fetchUserKeys(fork.UID, fork.AccessToken);
        masterKeys = await fetchMasterKeys(fork.UID, fork.AccessToken);
        if (!userKeys?.length || !masterKeys?.length) {
            warnings.push(
                `Could not fetch encryption keys (childClientID "${childClientID}" may lack Lumo scope - ` +
                'try auth.sessionFork.childClientID: "linux-lumo" instead). Conversation sync will be disabled.'
            );
        }
    } else {
        logger.info('Sync disabled - encryption keys not fetched');
    }

    const tokens: StoredTokens = {
        method: 'session-fork',
        uid: fork.UID,
        accessToken: fork.AccessToken,
        refreshToken: fork.RefreshToken,
        keyPassword,
        extractedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + fork.ExpiresIn * 1000).toISOString(),
        userKeys,
        masterKeys,
    };

    const vaultPath = resolveProjectPath(authConfig.vault.path);
    const keyConfig: VaultKeyConfig = {
        keychain: authConfig.vault.keychain,
        keyFilePath: authConfig.vault.keyFilePath,
    };
    await writeVault(vaultPath, tokens, keyConfig);
    logger.info({ vaultPath }, 'Tokens saved to encrypted vault');

    return { tokens, warnings };
}
