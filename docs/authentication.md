# Authentication

Authenticating to Proton is not straightforward: different flows depending on user settings (2FA, hardware keys), CAPTCHA challenges, and auth tokens not having the necessary scopes. The good news is you only have to log in once; after that, secrets are securely saved in an encrypted vault and tokens are refreshed automatically.

## Security

**Passwords are never logged or stored.** They are used only during the authentication handshake and immediately discarded.

**Tokens are encrypted at rest.** All authentication data (access tokens, refresh tokens, key passwords) is stored in an AES-256-GCM encrypted vault (`sessions/vault.enc`). The encryption key is stored separately in your OS keychain (Linux: Secret Service/GNOME Keyring, macOS: Keychain, Windows: Credential Manager) or in a Docker secret file for headless environments.

## Quick Start

```bash
tamer auth
# Select method:
#   1. session-fork   - Sign in via account.proton.me in your browser (default)
#   2. login          - Enter Proton credentials
#   3. browser        - Extract from logged-in browser session
#   4. login-captcha  - Like login, but can also solve a CAPTCHA
```

After successful authentication, `config.yaml` is updated with your selected method.

---

## Session-fork (Default)

Sign in to account.proton.me the way you normally would (any 2FA method, security keys, passkeys, SSO), in whatever browser you like - on this machine or any other, e.g. your phone. `lumo-tamer` never sees your password: it reserves a "session fork" (the same SSO mechanism Proton uses internally to hand a session between Mail, Calendar, Drive, Pass, and Lumo), prints a sign-in URL and a QR code, and polls Proton's servers until you've signed in. No running browser or inbound network access is needed on the machine running `lumo-tamer`, so this works headless and over SSH without any port forwarding.

Two ways to complete it, both leading to the same sign-in:
- **Open the printed URL** in any browser, on any device, and sign in there with your usual credentials/2FA.
- **Scan the QR code from within a Proton app** you're already signed into on your phone (Proton Mail/Calendar/etc: "Trouble signing in?" -> "Sign in with QR code") to approve instantly, no typing anything. This QR is *not* a URL - don't scan it with a regular camera/QR app, it'll show "Invalid format" there.

This is the only method besides `browser` that supports full conversation sync.

### Why Session-fork?

- **Any login method**: 2FA, security keys, passkeys, SSO - whatever your account normally uses, handled entirely by account.proton.me
- **No browser needed on this machine**: just polls an API endpoint; sign in from any device
- **Full conversation sync**: fetches `userKeys`/`masterKeys` directly, same as `browser`, but via plain API calls instead of browser scraping
- **SSH/headless friendly**: print-a-URL-and-poll needs no callback, deep link, or port forwarding

### Setup

1. Run `tamer auth session-fork` (or just `tamer auth`, since it's the default).
2. Either open the printed URL in a browser and sign in, or scan the QR code from within an already-signed-in Proton app on your phone (see above).
3. `lumo-tamer` polls automatically and continues once you're signed in (up to 10 minutes by default).

### Config

```yaml
auth:
  method: session-fork
  sessionFork:
    pollIntervalSeconds: 10
    maxPollAttempts: 60
    maxConsecutiveFailures: 3
    # Must carry Lumo's app scope. If account.proton.me rejects this value,
    # try a desktop client ID instead, e.g. "linux-lumo".
    childClientID: "web-lumo"
    # QR code for Proton's own "sign in with another device" feature (see above).
    showQrCode: true
```

### Limitations

- **Proprietary, undocumented protocol**: this is Proton's internal session-fork mechanism, reverse-engineered from Proton's open-source clients (WebClients, the Pass CLI, lumo-desktop) rather than a documented public API - it could change without notice.
- **10-minute window**: if you don't finish signing in within `pollIntervalSeconds * maxPollAttempts`, the command times out and you need to re-run it.

Confirmed working end-to-end (2026-12-01): the default `childClientID:
"web-lumo"` comes back with `lumo` in the fork's `Scopes`, and
`userKeys`/`masterKeys` fetch successfully, enabling full conversation sync.

### Troubleshooting

**"Could not fetch encryption keys" warning after signing in**
- The `childClientID` didn't carry Lumo's app scope. Try `auth.sessionFork.childClientID: "linux-lumo"` (or `"macos-lumo"`/`"windows-lumo"`) instead of the default `"web-lumo"`, then re-run `tamer auth session-fork`.

**Sign-in times out**
- You have `maxPollAttempts * pollIntervalSeconds` seconds (10 minutes by default) to finish signing in after the URL is printed. Re-run the command if you need more time, or raise `maxPollAttempts`.

---

## Login

A secure and lightweight option where you provide your credentials. Requires Go. No support for CAPTCHA or conversation sync.

Uses Proton's SRP (Secure Remote Password) protocol via a Go binary built from [go-proton-api](https://github.com/henrybear327/go-proton-api).

### Why Login?

- **No browser dependency**: Pure API-based authentication
- **Direct keyPassword access**: Derives the mailbox password needed for encryption

### Setup

1. Build the Go binary:
   ```bash
   # Requires Go 1.26+
   npm run build:login # or npm run build:all
   ```
2. Run `tamer auth login`
3. Enter username, password, and TOTP code (if 2FA is enabled).

> **Tip:** If you hit a CAPTCHA, try logging in to Proton in any regular browser from the same IP first. This may clear the challenge for subsequent login attempts.

### Config

```yaml
auth:
  method: login
  login:
    binaryPath: "./dist/proton-auth"
    # Headers to help avoid CAPTCHA
    appVersion: "macos-drive@1.0.0-alpha.1+rclone"
    userAgent: "Mozilla/5.0 ..."
```

### Limitations

- **CAPTCHA**: May trigger CAPTCHA on Proton's servers (see tip above)
- **No conversation sync**: Cannot fetch userKeys/masterKeys due to API scope restrictions
- **TOTP only**: Only supports TOTP for 2FA (no security keys)
- **Two-password accounts**: Does not prompt for a separate mailbox password, so it derives the wrong keyPassword for accounts in two-password mode. Use `login-captcha` or `browser` instead.

### Troubleshooting

**"proton-auth binary not found"**
- Build it: `cd src/auth/login/go && go build -o ../../../../dist/proton-auth && cd -`

**"Authentication failed"**
- Verify username/password
- Check if 2FA is enabled (will prompt for TOTP)
- Try `session-fork` or `browser` method as fallback

---

## Browser

Use a Chrome browser with remote debugging enabled to log in. Tokens will be extracted once. This is the only method that supports full conversation sync, and it lets you pass a CAPTCHA in the browser if needed.

### Why Browser?

- **Full conversation sync**: Only method that caches userKeys and masterKeys needed for conversation persistence
- **Any 2FA method**: Works with TOTP, security keys, etc.
- **CAPTCHA support**: Handle CAPTCHAs directly in the browser

### Setup

1. Launch a browser with remote debugging:
   - Use your own Chrome(-based) browser: `chrome --remote-debugging-port=9222`. You'll probably need to add more arguments, like `--user-data-dir=<custom dir> --remote-debugging-address=0.0.0.0 --remote-debugging-allowed-origins=*`. See [Chrome DevTools Protocol documentation](https://chromedevtools.github.io/devtools-protocol/) for more information.
   - Or use the provided Docker image: `docker compose up lumo-tamer-browser` (access browser GUI at http://localhost:3001)
2. Once the browser is running, log in to https://lumo.proton.me in it.
3. Run `tamer auth browser`.
4. Enter the CDP endpoint when prompted (ie. `http://localhost:9222`, or `http://browser:9222` when using both  `lumo-tamer` and `lumo-tamer-browser` docker containers).

### Limitations

- **CDP setup complexity**: Setting up Chrome DevTools Protocol can be tricky: getting the right command-line arguments, network access, and port forwarding to work may take some time.
- **Browser needed again on token expiry**: If tokens can't be refreshed (e.g. session revoked), you need a running browser to re-authenticate.
- **Docker container size**: The provided Docker browser container is ~1 GB, which is a lot just for authentication.

### Config

```yaml
auth:
  method: browser
  browser:
    cdpEndpoint: "http://localhost:9222"  # or "http://browser:9222" for Docker
```

### Troubleshooting

**"No browser contexts found. Is the browser running?"**
- Verify the browser is running and the CDP endpoint is reachable: `curl http://localhost:9222/json/version`
- If the browser is on a different machine, you may need to forward the port, e.g. with socat: `socat TCP-LISTEN:9222,fork TCP:<remote-host>:<remote-port>`
- Check firewall/network settings

**"Login timeout. Please log in and try again."**
- The browser was reached but you're not logged in to Lumo. Log in to https://lumo.proton.me in the browser, then re-run `tamer auth browser`.

**"No AUTH-\* cookie found for lumo.proton.me"**
- The browser is on the Lumo page but has no valid auth cookies. Try logging out and back in within the browser.

**"Browser session is not authenticated"**
- The browser session exists but the AUTH cookie is missing or expired. Log in again in the browser.

**`tamer auth` succeeds but `tamer` or `tamer server` fails**

Similar issues:
```
WARN: Persisted session blob found but ClientKey fetch failed
WARN: Conversation persistence may not work without ClientKey
```
- Your browser may be maintaining multiple active sessions, confusing the extraction logic. Log out of Proton, clear all browser data for all proton.me domains (account, root, lumo), then log in again and re-run `tamer auth browser`.

---

## Login-captcha

Same credential-based flow as Login, but can also solve a CAPTCHA challenge itself: it serves a local page, opens it in your default browser, and retries the login once you solve it. Requires Go. No support for conversation sync.

Uses [proton-auth](https://github.com/Arsylk/proton-auth) by Arsylk, a standalone Go library and CLI built on [go-proton-api](https://github.com/henrybear327/go-proton-api). lumo-tamer pins its version in `src/auth/login-captcha/go/go.mod` and runs the binary; this repository carries no login code for this method, only the pinned, checksum-verified build.

This is a separate, opt-in method from `login`.

### Why Login-captcha?

- **Handles CAPTCHA itself**: No need to fall back to the browser method when Proton asks for a CAPTCHA
- **Two-password accounts**: Automatically prompts for the separate mailbox password when the account needs one; plain `login` has no such prompt and derives the wrong keyPassword for these accounts
- **Direct keyPassword access**: Same as Login, derives the mailbox password needed for encryption

### Setup

1. Build the binary:
   ```bash
   # Requires Go 1.26+
   npm run build:login-captcha # or npm run build:all
   ```
2. Run `tamer auth login-captcha`
3. Enter username, password, TOTP code (if 2FA is enabled), and mailbox password (only asked if the account uses two-password mode).
4. If Proton demands a CAPTCHA, it is served on a local URL and opened in your default browser (set `captchaAutoOpen: false` to disable auto-open). Solve it there and login continues automatically. On a headless machine, forward the printed port first: `ssh -L <port>:127.0.0.1:<port> <host>`, then open the URL locally.

### Config

```yaml
auth:
  method: login-captcha
  login:
    # Shared with the login method: headers to help avoid CAPTCHA
    appVersion: "macos-drive@1.0.0-alpha.1+rclone"
    userAgent: "Mozilla/5.0 ..."
  loginCaptcha:
    binaryPath: "./dist/proton-auth-captcha"
    # Open the CAPTCHA page in the default browser automatically
    captchaAutoOpen: true
    # Extra flags passed through to the binary as-is, e.g. ["-proxy", "socks5://host:1080"]
    # See https://github.com/Arsylk/proton-auth#readme for available flags
    extraArgs: []
```

### Limitations

- **CAPTCHA needs a browser somewhere**: When Proton requires a CAPTCHA, you solve it on a locally served page (see Setup above)
- **No conversation sync**: Cannot fetch userKeys/masterKeys due to API scope restrictions
- **TOTP only**: Only supports TOTP for 2FA (no security keys)
- **Third-party binary**: Unlike `login`, this depends on a Go project maintained outside this repository (MIT licensed, pinned by version)
- **Advanced flags need `extraArgs`**: `tamer auth login-captcha` always runs the binary interactively and only sets `--app-version`/`--user-agent`/`--captcha-auto-open` by default. Other flags (env-var credentials, `--totp-secret`, `--proxy`, `--skip-key-password`, etc.) are not modeled individually, use `loginCaptcha.extraArgs` to pass them through. See [proton-auth's README](https://github.com/Arsylk/proton-auth#readme) for what's available.

### Troubleshooting

**"proton-auth binary not found"**
- Build it: `npm run build:login-captcha`

**"Authentication failed"**
- Verify username/password
- Check if 2FA is enabled (will prompt for TOTP)
- Try the `session-fork`, `login`, or `browser` method as fallback

---

## Comparison

| Feature | Session-fork | Login | Browser | Login-captcha |
|---------|--------------|-------|---------|----------------|
| Conversation sync | Yes | No | Yes | No |
| keyPassword | Yes | Yes | Yes | Yes |
| Token refresh | Automatic | Automatic | Automatic | Automatic |
| 2FA support | Any | TOTP only | Any | TOTP only |
| CAPTCHA handling | Browser handles | May fail | Browser handles | Local page in browser |
| Extra tools needed | None | Go binary | Browser + CDP | Go binary (3rd-party) |

### Conversation Sync

Only **session-fork** and **browser** auth support conversation sync because:
- Their tokens have full API scope (including `/lumo/*` endpoints)
- Both cache `userKeys` and `masterKeys` which bypass scope checks
- Login and login-captcha tokens lack the `lumo` scope needed for the spaces API

---

## Token Refresh

All auth methods support automatic token refresh:

```yaml
auth:
  autoRefresh:
    enabled: true        # Enable automatic refresh (default: true)
    intervalHours: 20    # Scheduled refresh interval (default: 20)
    onError: true        # Refresh on 401 errors (default: true)
```

### How It Works

All methods store a `refreshToken` and use Proton's `/auth/refresh` endpoint:
- On a schedule (every `intervalHours`)
- On 401 errors (if `onError: true`)

### Manual Refresh

- **CLI command**: `/refreshtokens`
- **API**: `POST /v1/auth/refresh`

### Troubleshooting

When token refresh fails, make sure that:
- Your browser/lumo tabs used for the `browser` auth method are closed after extraction.
- You don't reuse the same tokens (from `browser`) across different machines.

---

## Auth Status

Check current authentication status:

```bash
tamer auth status
```

Shows:
- Current auth method
- Token validity
- Conversation sync support status
- Any warnings

---

## Logout

Use the `/logout` command in any chat (CLI or API).

```bash
# API
curl -X POST http://localhost:3003/v1/auth/logout \
  -H "Authorization: Bearer your-api-key"
```

This revokes the session on Proton's servers and deletes the local token cache.
