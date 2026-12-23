/** What runs on the device. A web page has neither: the server gives it the current version at each load. */
export const appBinary = (): { bundle: string | null; build: string | null } => ({
    bundle: null,
    build: null,
})
