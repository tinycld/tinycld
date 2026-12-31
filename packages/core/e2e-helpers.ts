// The helpers run in Node. The project of the app gets its types through `vite.config.ts`, and the project of a feature
// has no such file, so this line gives them to a spec of a feature.
/// <reference types="node" />

// The shared part of the e2e tests under one name, so that a spec of a feature needs no path out of its package. Only
// Playwright loads it. A helper for the screens of one area stays in a file of that area (`CONVERSION.md`, "e2e helper").
export * from '../../tests/e2e/harness/accounts'
export { BROWSER_ARGS } from '../../tests/e2e/harness/browser-args'
export * from '../../tests/e2e/harness/test'
export { totpCode } from '../../tests/e2e/harness/totp'
export * from '../../tests/e2e/helpers'
export * from '../../tests/e2e/setup-helpers'
