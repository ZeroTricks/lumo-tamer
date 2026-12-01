/**
 * Fetch userKeys/masterKeys for a session-fork-derived session.
 *
 * Same endpoints browser/authenticate.ts's fetchUserInfo/fetchMasterKeys hit, but
 * called directly via fetch instead of through a Playwright page - a forked session
 * already carries a plain Bearer-token-friendly Authorization header, no browser needed.
 */

import { APP_VERSION_HEADER } from '@lumo/config.js';
import { PROTON_URLS } from '../../app/urls.js';
import { logger } from '../../app/logger.js';
import type { CachedUserKey, CachedMasterKey } from '../../lumo-client/types.js';

function authHeaders(uid: string, accessToken: string): Record<string, string> {
    return {
        'x-pm-uid': uid,
        'x-pm-appversion': APP_VERSION_HEADER,
        Authorization: `Bearer ${accessToken}`,
    };
}

/** GET /api/core/v4/users - PGP private keys. */
export async function fetchUserKeys(uid: string, accessToken: string): Promise<CachedUserKey[] | undefined> {
    const response = await fetch(`${PROTON_URLS.ACCOUNT_API}/core/v4/users`, {
        headers: authHeaders(uid, accessToken),
    });

    if (!response.ok) {
        logger.warn({ status: response.status }, 'Failed to fetch user keys');
        return undefined;
    }

    const data = await response.json() as { User?: { Keys?: Array<{ ID: string; PrivateKey: string; Primary: number; Active: number }> } };
    const keys = data.User?.Keys;
    if (!keys?.length) {
        return undefined;
    }

    return keys.map(k => ({ ID: k.ID, PrivateKey: k.PrivateKey, Primary: k.Primary, Active: k.Active }));
}

/** GET /api/lumo/v1/masterkeys - requires a Lumo-scoped session. */
export async function fetchMasterKeys(uid: string, accessToken: string): Promise<CachedMasterKey[] | undefined> {
    const response = await fetch(`${PROTON_URLS.LUMO_API}/lumo/v1/masterkeys`, {
        headers: authHeaders(uid, accessToken),
    });

    if (!response.ok) {
        logger.warn({ status: response.status }, 'Failed to fetch master keys');
        return undefined;
    }

    const data = await response.json() as { MasterKeys?: Array<{ ID: string; MasterKey: string; IsLatest: boolean; Version: number }> };
    const masterKeys = data.MasterKeys;
    if (!masterKeys?.length) {
        return undefined;
    }

    return masterKeys.map(k => ({ ID: k.ID, MasterKey: k.MasterKey, IsLatest: k.IsLatest, Version: k.Version }));
}
