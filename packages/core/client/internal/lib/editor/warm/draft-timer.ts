/** After the last change. */
const IDLE_MS = 1000
/** After the first change that is not stored, for a user who does not stop. */
const LONGEST_MS = 5000

/** Says when a text goes to the storage of the device: soon after a change, and not at each key press. */
export function createDraftTimer(write: () => void) {
    let idle: ReturnType<typeof setTimeout> | undefined
    let longest: ReturnType<typeof setTimeout> | undefined

    function stop() {
        clearTimeout(idle)
        clearTimeout(longest)
        idle = undefined
        longest = undefined
    }
    function run() {
        stop()
        write()
    }
    return {
        change() {
            clearTimeout(idle)
            idle = setTimeout(run, IDLE_MS)
            longest ??= setTimeout(run, LONGEST_MS)
        },
        /** Writes now what waits: the page can stop in a moment. */
        flush() {
            if (longest !== undefined) run()
        },
        stop,
    }
}
