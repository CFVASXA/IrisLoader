# IrisLoader verification

Node.js 22 or later is required. The runtime regression suite uses Node's built-in runner and does not require npm dependencies:

```sh
npm test
```

The current suite has 286 tests. It covers Legacy compatibility, main-entry dual-engine integration, component dependency planning, failure cleanup, scoped resources and events, hot reload, incrementally updated renderer plans, data snapshots, installation transactions, uninstall/recovery, management API shutdown, window notifications and renderer status validation.

Tests use mocked Electron/DOM adapters, real temporary filesystem profiles, and native CommonJS/ESM fixtures. They do not launch QQ, access chat/account data, or change a real QQ installation. Temporary directory-link checks may require the permissions normally used by a Windows development environment.

Install fixed development dependencies before SDK and build checks:

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run test:sdk
npm run build
npm run test:release
```

`test:sdk` runs TypeScript 5.9.3 in strict/noEmit mode against both valid examples and expected type errors. `test:release` runs eight isolated Python packaging tests; it needs Python 3.10 or later.

For Windows environments where Node test child-process isolation fails unexpectedly, the complete runtime suite can also run without child isolation:

```sh
node --test --test-isolation=none --test-concurrency=1 tests/*.test.cjs
```

GitHub Actions is configured for Windows/Linux with Node 22/24 and Python 3.12. Configuration is not a claim that remote runs have already passed. Local verification on Windows/Node 26 passed all 286 Node tests, SDK checks, builds, and eight packaging tests before this source sync.

Mock and fixture results do not certify every QQ version or third-party plugin. alpha.3 has not completed real QQ settings-page acceptance. Private runtime logs, deployed plugins, migration manifests and backup receipts are excluded from Git.
