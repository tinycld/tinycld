import { running } from '@ferrobase/client/updates'

/** The name of the update that runs. Null when the app has none, as in development. */
export const runningBuild: string | null = running.updateId === '' ? null : running.updateId
