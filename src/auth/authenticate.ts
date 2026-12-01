/**
 * Authentication module for lumo-tamer
 *
 * Usage (via CLI):
 *   tamer auth                - Interactive authentication
 *   tamer auth session-fork    - Sign in via account.proton.me in your browser (recommended)
 *   tamer auth login           - Use login method directly
 *   tamer auth browser         - Use browser method directly
 *   tamer auth login-captcha   - Use login method with CAPTCHA support directly
 *   tamer auth status          - Show current auth status
 *
 * Prompts for auth method (with config value as default) and runs extraction:
 * - session-fork: Sign in via Proton's session-fork SSO mechanism, then poll for the result
 * - login: Run interactive SRP authentication (requires Go binary)
 * - browser: Extract tokens from browser session via CDP
 * - login-captcha: Like login, but can also solve a CAPTCHA via a local browser page
 *
 * Updates config.yaml with selected values after successful auth.
 */

import * as readline from 'readline';
import { authConfig, authMethodSchema, getConversationsConfig } from '../app/config.js';
import { logger } from '../app/logger.js';
import { runBrowserAuthentication } from './browser/authenticate.js';
import { runLoginAuthentication } from './login/authenticate.js';
import { runLoginCaptchaAuthentication } from './login-captcha/authenticate.js';
import { runSessionForkAuthentication } from './session-fork/authenticate.js';
import { AuthProvider } from './providers/index.js';
import { printStatus, printSummary, runStatus } from './status.js';
import { updateAuthConfig } from './update-config.js';
import type { AuthMethod } from './types.js';
import { print } from '../app/terminal.js';

const numToMethod: Record<string, AuthMethod> = { '1': 'session-fork', '2': 'login', '3': 'browser', '4': 'login-captcha' };
const methodToNum: Record<AuthMethod, string> = { 'session-fork': '1', login: '2', browser: '3', 'login-captcha': '4' };

/**
 * Prompt user to select authentication method
 */
async function promptForMethod(defaultMethod: AuthMethod): Promise<AuthMethod> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

  print('Select authentication method:');
  print('  1. session-fork   - Sign in via account.proton.me in your browser (recommended)');
  print('  2. login          - Enter Proton credentials (requires Go binary)');
  print('  3. browser        - Extract from logged-in browser session');
  print('  4. login-captcha  - Like login, but can also solve a CAPTCHA (requires Go binary)');
  print('');

  const defaultNum = methodToNum[defaultMethod] || '1';

  return new Promise(resolve => {
    rl.question(`Choice [${defaultNum}]: `, answer => {
      rl.close();
      const input = answer.trim() || defaultNum;

      // Try parsing as number first, then as method name
      const method = numToMethod[input] ?? authMethodSchema.safeParse(input).data ?? 'session-fork';
      resolve(method);
    });
  });
}

interface BrowserAuthResult {
  cdpEndpoint: string;
}

async function authenticateBrowser(): Promise<BrowserAuthResult> {
  const result = await runBrowserAuthentication();

  // Log warnings
  for (const warning of result.warnings) {
    logger.warn(warning);
  }

  // Summary
  const syncEnabled = getConversationsConfig().enableSync;
  if (!syncEnabled) {
    logger.info('Sync disabled - encryption keys not fetched');
  } else if (result.tokens.keyPassword) {
    logger.info('Extended auth data extracted - conversation persistence enabled');
  } else {
    logger.warn('Conversation persistence will use local-only encryption');
  }

  return { cdpEndpoint: result.cdpEndpoint };
}

/**
 * Run the auth command with the given arguments.
 * Called from CLI after config/logger are initialized.
 */
export async function runAuthCommand(argv: string[]): Promise<void> {
  const subArg = argv[0];

  // Handle status subcommand
  if (subArg === 'status') {
    return runStatus();
  }

  print('=== lumo-tamer authentication ===\n');

  // Determine method: from arg or interactive prompt
  const methodFromArg = authMethodSchema.safeParse(subArg).data;
  const defaultMethod = authConfig.method;
  const method = methodFromArg ?? await promptForMethod(defaultMethod);

  print(`Auth method: ${method}\n`);

  try {
    let cdpEndpoint: string | undefined;

    switch (method) {
      case 'browser': {
        const result = await authenticateBrowser();
        cdpEndpoint = result.cdpEndpoint;
        break;
      }
      case 'login':
        await runLoginAuthentication();
        break;
      case 'login-captcha':
        await runLoginCaptchaAuthentication();
        break;
      case 'session-fork': {
        const result = await runSessionForkAuthentication();
        for (const warning of result.warnings) {
          logger.warn(warning);
        }
        break;
      }
      default:
        throw new Error(`Unknown auth method: ${method}`);
    }

    // Flush logger before showing status (pino is async)
    logger.flush();
    await new Promise(resolve => setTimeout(resolve, 100));

    // Update config.yaml with selected values
    updateAuthConfig({
      method,
      cdpEndpoint,
    });

    // Show status after extraction - reload from vault
    const provider = await AuthProvider.create();
    const status = provider.getStatus();
    printStatus(status);
    printSummary(status, provider);

    print('\nYou can now run: tamer or tamer server');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error({ err: error }, `Authentication failed: ${message}`);
    process.exit(1);
  }
}
