// A web page has no update of its own: the client loads the page again when the server has a new build
// (`client-build.ts`).

export function startAppUpdates(): () => void {
    return () => {}
}

export const restartIntoUpdate = (): Promise<void> => Promise.resolve()

export const tryUpdateAgain = (): Promise<void> => Promise.resolve()

/** Loads the app again with the build that the server has now. */
export const loadAppAgain = async (): Promise<void> => location.reload()
