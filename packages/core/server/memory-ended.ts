/**
 * Whether a `catch` got the end of the memory of the call. At our pin, it can come there as `null`.
 *
 * Only `null` and `undefined`: server code can throw a text or a number, and that must not stop the work of the others.
 */
export const isMemoryEnd = (error: unknown): error is null | undefined =>
    error === null || error === undefined

/**
 * Call it first in each `catch` of a job that logs the error and goes on. A job that goes on after the end of its memory
 * can end well, and the work that it did not do is lost with no failed job.
 *
 * Not in a `catch` around a function of a package: a package can throw `null`, or reject with no value, and that would
 * stop the work of the others.
 *
 * Ferrobase confirmed this as a defect, and G125 corrects it. After that, JavaScript never sees the end of the memory: the
 * call ends, its writes roll back, and the job gets `job_failed` with the code `out_of_memory`. This guard is then
 * harmless and can go.
 */
export function rethrowIfMemoryEnded(error: unknown): void {
    if (isMemoryEnd(error)) throw error
}
