interface Store {
    readonly status: string
    cleanup(options?: { dependents?: boolean }): Promise<void>
}

interface LiveQuery extends Store {
    reload(): Promise<void>
}

/** Reads the rows of a live query again, also after a failure. `source` is the collection that the query reads. */
export async function reloadQuery(
    source: Store,
    query: LiveQuery | null | undefined
): Promise<void> {
    // `reload` refuses a collection that crashed. A cleanup ends the crash, and `reload` then starts it again.
    if (source.status === 'crashed') await source.cleanup({ dependents: true })
    if (query?.status === 'crashed') await query.cleanup()
    await query?.reload()
}
