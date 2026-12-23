/** The server that a web page came from. A page talks only to this one. Null in the native app and in Node. */
export const pageOrigin = (): string | null => globalThis.location?.origin ?? null
