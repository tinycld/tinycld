/** The pauses before the next tries to load a file that did not come from a server that answers. */
const RETRY_PAUSES_MS = [1_000, 3_000]
const NO_SERVER_PAUSE_MS = 3_000
/** The pause before the next look at where the user is. */
export const RETURN_PAUSE_MS = 1_000

interface FailedLoad {
    /** The server answered after the failure. */
    isAnswered: boolean
    /** The failures before this one while the server answered. */
    failures: number
    /** The user is on the landing page. */
    isHere: boolean
    /** The page that the user chose is on its way. */
    isLeaving: boolean
}

/** What a landing page does after the file of its target did not come: a new load after a pause, or a document. */
export function nextStep({
    isAnswered,
    failures,
    isHere,
    isLeaving,
}: FailedLoad): 'document' | { pauseMs: number; failures: number } {
    // A document would show the error page of the browser
    if (!isAnswered) return { pauseMs: NO_SERVER_PAUSE_MS, failures }
    if (failures < RETRY_PAUSES_MS.length)
        return { pauseMs: RETRY_PAUSES_MS[failures], failures: failures + 1 }
    // A document would stop the load of the page that the user chose
    if (!isHere || isLeaving) return { pauseMs: RETURN_PAUSE_MS, failures }
    // The server can have a new version, without this file. A new document gets the files of that version.
    return 'document'
}
