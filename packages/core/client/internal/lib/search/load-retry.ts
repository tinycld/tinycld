/**
 * For the code that the search loads. As One does it for a route: three more tries over a short break of the network. The
 * default waits 7 seconds before it says something to a user who looks at the open search.
 */
export const LOAD_RETRY = { retry: 3, retryDelay: 500 } as const
