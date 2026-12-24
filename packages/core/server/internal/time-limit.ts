/**
 * The result of the work, or a `TimeoutError` at the limit. For the code of a package in a job of core: the server stops
 * the full job at 10 s, and then core could not write its end. The work itself is not stopped.
 */
export async function withinTime<T>(limitMs: number, work: () => T | Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const end = new Promise<never>((_, reject) => {
        const tooLate = new DOMException('The work took too long.', 'TimeoutError')
        timer = setTimeout(() => reject(tooLate), limitMs)
    })
    try {
        return await Promise.race([work(), end])
    } finally {
        clearTimeout(timer)
    }
}
