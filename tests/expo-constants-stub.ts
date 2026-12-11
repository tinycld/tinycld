// Stub for `expo-constants` in unit tests. The real module reads the app
// manifest from native modules that a Node test environment does not have.
// The stub carries an app config with no settings, so code that reads one
// (core/lib/route-prefetch.ts) gets its default.
const Constants = {
    expoConfig: { version: '0.0.0-test', extra: {} as Record<string, unknown> },
}

export default Constants
