// A web page has no update of its own: the client loads the page again when the server has a new build
// (`client-build.ts`).

export function startAppUpdates(): () => void {
    return () => {}
}

export const restartIntoUpdate = (): Promise<void> => Promise.resolve()

export const tryUpdateAgain = (): Promise<void> => Promise.resolve()
