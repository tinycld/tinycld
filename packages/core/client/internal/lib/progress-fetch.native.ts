/** The `fetch` of the session. Native gives no progress of an upload until G20, so it ignores `onUploadProgress`. */
export const progressFetch: typeof fetch = (input, init) => globalThis.fetch(input, init)
