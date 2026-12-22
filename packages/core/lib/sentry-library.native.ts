import { running } from '@ferrobase/client/updates'

// Not `import('@sentry/react-native')`: with it in the bundle, a development app does not start before G39 of
// FERROBASE-GAPS.md is in the pin. Until then the log keeps its last records in memory and sends nothing.
export const loadSentry = async () => null

export const runningBuild: string | null = running.updateId === '' ? null : running.updateId
