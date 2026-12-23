// The shared part of the e2e tests under one name, so that a spec of a feature needs no path out of its package. Only
// Playwright loads it. A helper for the screens of one area stays in a file of that area (`CONVERSION.md`, "e2e helper").
export * from '../../tests/e2e/harness/accounts'
export { readSeedAnchor } from '../../tests/e2e/harness/seed-anchor'
export * from '../../tests/e2e/harness/test'
export { totpCode } from '../../tests/e2e/harness/totp'
export * from '../../tests/e2e/helpers'
