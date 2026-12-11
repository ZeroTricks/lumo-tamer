/**
 * HTTP calls for Proton's session-fork SSO flow.
 *
 * Endpoints per WebClients' packages/shared/lib/api/auth.ts:
 *   GET  /api/auth/v4/sessions/forks            - anonymous reserve
 *   GET  /api/auth/v4/sessions/forks/<selector>  - pull (poll until deposited)
 */

import { APP_VERSION_HEADER } from '@lumo/config.js';
import { PROTON_URLS } from '../../app/urls.js';
import { logger } from '../../app/logger.js';

export interface ReservedFork {
    selector: string;
    userCode: string;
}

export interface PullForkResponse {
    Payload: string;
    LocalID: number;
    UID: string;
    AccessToken: string;
    RefreshToken: string;
    ExpiresIn: number;
    TokenType: string;
    Scopes: string[];
}

/** Reserve an empty fork slot. Anonymous: no session required. */
export async function reserveFork(): Promise<ReservedFork> {
    const response = await fetch(`${PROTON_URLS.LUMO_API}/auth/v4/sessions/forks`, {
        headers: { 'x-pm-appversion': APP_VERSION_HEADER },
    });

    if (!response.ok) {
        const body = await response.text().catch(() => '');
        throw new Error(`reserve fork failed: HTTP ${response.status} ${body.slice(0, 200)}`);
    }

    const data = await response.json() as { Selector: string; UserCode: string };
    return { selector: data.Selector, userCode: data.UserCode };
}

/**
 * Try to pull a deposited fork. Returns `undefined` if it hasn't been deposited yet
 * (not an error - the caller polls), and throws on an actual transport/HTTP error.
 */
export async function pullFork(selector: string): Promise<PullForkResponse | undefined> {
    const response = await fetch(`${PROTON_URLS.LUMO_API}/auth/v4/sessions/forks/${encodeURIComponent(selector)}`, {
        headers: { 'x-pm-appversion': APP_VERSION_HEADER },
    });

    if (response.status === 404 || response.status === 422) {
        return undefined;
    }

    if (!response.ok) {
        const body = await response.text().catch(() => '');
        throw new Error(`pull fork failed: HTTP ${response.status} ${body.slice(0, 200)}`);
    }

    const data = await response.json() as PullForkResponse;
    logger.debug({ uid: data.UID.slice(0, 8) + '...', scopes: data.Scopes }, 'Fork deposited');
    return data;
}
