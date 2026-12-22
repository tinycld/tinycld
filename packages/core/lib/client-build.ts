import type { ConnectBase } from '@ferrobase/client'

/**
 * What the app tells the server about its own version. A web page needs nothing: the client reads the build from the
 * page, and reloads the page when the server has a new one.
 */
export const clientBuild = (): Pick<ConnectBase, 'build' | 'platform' | 'onStale'> => ({})
