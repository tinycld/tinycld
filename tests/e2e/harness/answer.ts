// Limits for questions to a browser that can hang.

export const ANSWER_MS = 2000

export const pause = (ms: number) => new Promise<undefined>(resolve => setTimeout(resolve, ms))

/** The value, or `undefined` when it does not come in time or the page is gone. */
export const answerOf = <T>(value: Promise<T>, ms = ANSWER_MS): Promise<T | undefined> =>
    Promise.race([value.catch(() => undefined), pause(ms)])
