// Ferrobase gives a call one second of JavaScript with no wait, a turn, and much more for the whole call. So long work is a
// generator that stops at short intervals, and the one who runs it says what happens there.

export type Steps<T> = Generator<undefined, T>

/** A part of the second: the last step of a turn can be long, and a slow server takes a few times as long. */
export const TURN_MS = 40

export function atOnce<T>(steps: Steps<T>): T {
    let step = steps.next()
    while (!step.done) step = steps.next()
    return step.value
}

/**
 * Runs the steps and ends the turn when it has run for `TURN_MS`: the answer of a timer starts a new one, and other calls
 * go on meanwhile. So it does not work where Ferrobase refuses timers: in a hook that runs in the write, in a transaction or
 * in a seed. Two of them in one call run in turn, and the call needs the memory of both.
 */
export async function inTurns<T>(steps: Steps<T>): Promise<T> {
    let began = Date.now()
    let step = steps.next()
    while (!step.done) {
        if (Date.now() - began >= TURN_MS) {
            await new Promise<void>(resolve => {
                setTimeout(resolve, 0)
            })
            began = Date.now()
        }
        step = steps.next()
    }
    return step.value
}
