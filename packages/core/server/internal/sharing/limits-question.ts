// The question of a package for the download limits of the operator. Only core can read its own config, so the package
// asks with a write of this settings row, and the hook of core refuses the write with the limits. No such row is stored.
// Package code imports this file, so it does not reach `ferrobase:server`.

export const LIMITS_QUESTION = { app: 'core', name: 'share_download_limits' } as const

/** The `reason` of the refusal. Its message is the limits as JSON. */
export const LIMITS_ANSWER = 'share_download_limits'
