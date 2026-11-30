/**
 * Vitest global setup - runs before all test files.
 *
 * Initializes config and logger so modules that depend on them
 * (most of src/) can be imported without errors.
 */

import { vi } from 'vitest';

// Polyfill ES2024 Uint8Array.fromBase64/toBase64 (native in Node.js 25+)
import '../src/shims/uint8array-base64-polyfill.js';

// Tests must see config.defaults.yaml only. loadConfigYaml() otherwise reads
// the real, developer-local config.yaml, letting machine-specific overrides
// leak into test results.
vi.mock('../src/app/config-file.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/config-file.js')>()),
  loadConfigYaml: () => ({}),
}));

import { initConfig } from '../src/app/config.js';
import { initLogger } from '../src/app/logger.js';
import { initHome } from '../src/app/paths.js';

// Initialize home directory (uses platform default in tests)
initHome();

// Load config.defaults.yaml (server mode gives us all config sections)
initConfig('server');

// Silent logger - only fatal errors show up in test output
initLogger(
  { level: 'fatal', target: 'stdout', filePath: '', messageContent: false },
  { consoleShim: false },
);
