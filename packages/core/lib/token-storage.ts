import { memoryStorage } from '@ferrobase/client/auth'

/**
 * The store of the refresh token. On web it stays empty: the server keeps the token in an HttpOnly cookie, so no script
 * of the page can read it. The native file uses the key store of the system.
 */
export const tokenStorage = memoryStorage()
