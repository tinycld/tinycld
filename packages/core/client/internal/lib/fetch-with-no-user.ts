/** `fetch` for the address of a shared file, which needs no user. It sends no cookie. */
export const fetchWithNoUser = (url: string, init?: RequestInit): Promise<Response> =>
    fetch(url, { ...init, credentials: 'omit' })

/**
 * `fetch` for a step of a sign-in with no user: the browser keeps the cookie of the answer, and also sends the one that it
 * has. Only for the routes of `signInFromShare`.
 */
export const fetchWithCookie = (url: string, init?: RequestInit): Promise<Response> =>
    fetch(url, { ...init, credentials: 'include' })
