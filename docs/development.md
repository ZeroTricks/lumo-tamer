# Development

## Setup

```bash
npm install
npm run build
```

See the [README](../README.md) for authentication setup.

## Dev Commands

```bash
npm run dev:server           # API server with hot reload (tsx watch)
npm run dev:cli              # CLI
npm run dev:auth             # Authentication tool

npm run dev:server:debug     # API server with Node inspector (port 9229)
npm run dev:cli:debug        # CLI with Node inspector
```

Hot reload uses `tsx watch`. Edit, save, done.

To attach a debugger, open `chrome://inspect` in Chrome and add `localhost:9229`, or use the included VSCode launch configurations.

## Build

```bash
npm run build                # TypeScript compilation + alias resolution

# Optional: Go binary for login auth method
cd src/auth/login/go && go build -o ../../../../dist/proton-auth && cd -

# Optional: Go binary for login-captcha auth method
npm run build:login-captcha
```

## Project Structure

```
packages/
├── lumo/                      # @lumo/* - synced from Proton WebClients/applications/lumo/src/app/ (do not edit)
└── proton/                    # @proton/* - synced from Proton WebClients/packages (do not edit)
src/
├── tamer.ts                   # Entry point (CLI, server, auth)
├── api/                       # OpenAI-compatible API
│   └── routes/                # /v1/responses, /v1/chat/completions, etc.
├── app/                       # Shared application logic
│   ├── config.ts              # Configuration management
│   ├── commands.ts            # Slash commands (/save, /help, /logout, etc.)
│   └── logger.ts              # Pino logger
├── cli/                       # CLI client (interactive mode, file ops, code execution)
├── auth/                      # Authentication (browser, login, login-captcha)
│   ├── browser/               # CDP-based browser token extraction
│   ├── login/                 # Go SRP binary integration
│   ├── login-captcha/         # Go SRP binary integration with CAPTCHA support
│   └── vault/                 # Encrypted credential storage
├── lumo-client/               # Bridge: connects API/CLI to Proton's Lumo backend
├── mock/                      # Mock mode: simulated API responses for development
├── conversations/             # Conversation store, encryption, sync
│   ├── encryption/            # Key hierarchy (master key → space key → DEK)
│   └── sync/                  # Remote sync via upstream LumoApi
└── shims/                     # Non-Proton polyfills (IndexedDB, lodash, etc.)
```

See [upstream.md](upstream.md) for details on upstream files and shims.

## Upstream Sync

```bash
npm run sync-upstream

# With a visual diff tool:
DIFF_TOOL=meld npm run sync-upstream
```

Fetches files from GitHub, compares with local copies, and provides an interactive menu to review changes, update files, and track the upstream commit.

See [upstream.md](upstream.md) for file mappings.

## Mock Mode

Bypass authentication and use simulated Lumo responses for development:

```yaml
# config.yaml
test:
  mock:
    enabled: true
    scenario: "success"  # success, error, timeout, rejected, toolCall, misroutedToolCall, imageInput, weeklyLimit, cycle
```

Encryption and conversation sync are disabled automatically. Scenarios are adapted from Proton WebClients `applications/lumo/src/app/mocks/handlers.ts`; `misroutedToolCall` and `imageInput` (echoes the images received, for vision clients) are lumo-tamer additions in `src/mock/custom-scenarios.ts`.

## Testing

Framework: Vitest.

```bash
npm test              # Run all tests
npm run test:unit     # Unit tests only
npm run test:integration  # Integration tests only
```

### Test Structure

```
tests/
├── unit/             # Pure function/class tests
├── integration/      # HTTP endpoint tests
├── e2e/              # OpenAI SDK compatibility, CLI smoke tests
├── helpers/
│   └── test-server.ts  # Express app with mock dependencies
└── setup.ts          # Initializes config, silences logger
```

### Key Points

- Tests inject `createMockProtonApi()` directly, bypassing Application and config.yaml
- `tests/helpers/test-server.ts` creates an Express app with mock dependencies for integration tests
- `tests/setup.ts` initializes config and silences the logger for all tests

## Metrics

The server can expose Prometheus-compatible metrics at `/metrics`. To enable and configure:  
`config.yaml`:
```yaml
server:
  metrics:
    enabled: true
    collectDefaultMetrics: true
    prefix: "lumo_"
```

A Grafana dashboard is included at [`grafana-lumo-tamer-dashboard.json`](../grafana-lumo-tamer-dashboard.json).
