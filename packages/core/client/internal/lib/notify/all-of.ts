/** Runs `work` for each item. One that fails does not stop the others, and its error comes after them. */
export async function allOf<T>(
    items: readonly T[],
    work: (item: T) => Promise<void>
): Promise<void> {
    const results = await Promise.allSettled(items.map(work))
    const failure = results.find(result => result.status === 'rejected')
    if (failure) throw failure.reason
}
