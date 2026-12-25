/**
 * Call it first in each `catch` of a job that logs the error and goes on. At our pin, the end of the memory of a call can
 * come to a `catch` as `null`. A job that goes on after it ends well, and the work that it did not do is lost with no
 * failed job.
 *
 * Only `null` and `undefined`: a package can throw a text or a number, and that must not stop the work of the others.
 *
 * Ferrobase confirmed this as a defect, and G125 corrects it. After that, JavaScript never sees the end of the memory: the
 * call ends, its writes roll back, and the job gets `job_failed` with the code `out_of_memory`. This guard is then
 * harmless and can go.
 */
export function rethrowIfMemoryEnded(error: unknown): void {
    if (error === null || error === undefined) throw error
}
