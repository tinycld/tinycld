/** Ferrobase gives JS with no wait one second, and a promise of our own is no wait. The answer of a timer starts it again. */
export const newTurn = () =>
    new Promise<void>(resolve => {
        setTimeout(resolve, 0)
    })

/** For a loop over many values: call it for each value, and it starts a new turn when this one is long. */
export function shortTurns(mostMs = 100) {
    let start = Date.now()
    return async () => {
        if (Date.now() - start < mostMs) return
        await newTurn()
        start = Date.now()
    }
}
