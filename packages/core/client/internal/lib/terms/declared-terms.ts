import { type SlotEntry, slot } from 'ferrobase:packages'
import { useQueries } from '@tanstack/react-query'
import { publicQueryClient } from '@tinycld/core/client/internal/lib/public-query-client'
import { log } from '@tinycld/core/client/lib/logger'
import { isTermsVersion } from '@tinycld/core/shared/internal/lib/terms'
import type { PackageTerms } from '@tinycld/core/shared/lib/terms'
import { isChunkLoadError } from 'one'
import { useMemo } from 'react'

const CONTEXT = 'core.terms'

type TermsEntry = SlotEntry<PackageTerms>

/** The terms of the installed packages, one entry for each package. The list is fixed in the build. */
export function declaredTerms(): readonly TermsEntry[] {
    const byPackage = new Map<string, TermsEntry>()
    for (const entry of slot('core.terms')) {
        if (!byPackage.has(entry.package)) byPackage.set(entry.package, entry)
    }
    return [...byPackage.values()]
}

// The type check of a package can be skipped, so the value can have any form
function checked(terms: Partial<PackageTerms> | undefined): PackageTerms {
    const { version, body } = terms ?? {}
    if (!isTermsVersion(version)) throw new Error('The terms of a package have no good version')
    if (typeof body !== 'string' || body.trim() === '') {
        throw new Error('The terms of a package have no text')
    }
    return { version, body }
}

/** Null for terms that a new try does not correct. */
async function loadTerms(entry: TermsEntry): Promise<PackageTerms | null> {
    try {
        return checked((await entry.load()).default)
    } catch (error) {
        // The query tries again, and also when the network comes back
        if (isChunkLoadError(error)) throw error
        log.error(CONTEXT, error, { package: entry.package })
        return null
    }
}

const queryOf = (entry: TermsEntry) => ({
    queryKey: [CONTEXT, entry.package],
    queryFn: () => loadTerms(entry),
    // A file of the build. It does not change, and one wrong file gives one line in the log
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
    networkMode: 'always' as const,
    refetchOnReconnect: true,
})

const dataOf = (results: { data: PackageTerms | null | undefined }[]) =>
    results.map(({ data }) => data)

/**
 * The terms by the name of the package: undefined while they load, and null when the app cannot read them.
 *
 * An entry of a slot gives nothing without a load, so the version comes with the text. A version in another module would
 * let the two differ, and only the packages with terms wait for this small file.
 */
export function useDeclaredTerms(): ReadonlyMap<string, PackageTerms | null | undefined> {
    const entries = useMemo(declaredTerms, [])
    const queries = useMemo(() => entries.map(queryOf), [entries])
    // The terms are the same for each user, and a page above the sign-in asks for them too
    const loaded = useQueries({ queries, combine: dataOf }, publicQueryClient)
    return useMemo(
        () => new Map(entries.map((entry, index) => [entry.package, loaded[index]])),
        [entries, loaded]
    )
}
