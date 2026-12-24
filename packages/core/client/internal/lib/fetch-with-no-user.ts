/** `fetch` for the address of a shared file, which needs no user. It sends no cookie. */
export const fetchWithNoUser = (url: string, init?: RequestInit): Promise<Response> =>
    fetch(url, { ...init, credentials: 'omit' })
