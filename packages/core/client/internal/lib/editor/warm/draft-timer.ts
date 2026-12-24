/** After the last change. */
const IDLE_MS = 1000
/** After the first change that is not stored, for a user who does not stop. */
const LONGEST_MS = 5000

/**
 * Says when a text goes to the storage of the device: soon after a change, and not at each key press. `write` returns
 * false when the device did not take the text. It then waits for the next change or `flush`.
 */
export function createDraftTimer(write: () => boolean) {
    let idle: ReturnType<typeof setTimeout> | undefined
    let longest: ReturnType<typeof setTimeout> | undefined
    let isWaiting = false

    function stop() {
        clearTimeout(idle)
        clearTimeout(longest)
        idle = undefined
        longest = undefined
        isWaiting = false
    }
    function run(): boolean {
        stop()
        isWaiting = !write()
        return !isWaiting
    }
    return {
        run,
        change() {
            isWaiting = true
            clearTimeout(idle)
            idle = setTimeout(run, IDLE_MS)
            longest ??= setTimeout(run, LONGEST_MS)
        },
        /** Writes now what waits: the page can stop in a moment. */
        flush() {
            if (isWaiting) run()
        },
        stop,
    }
}
