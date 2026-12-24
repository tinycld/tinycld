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

interface DeclaredTerms {
    readonly package: string
    /** One, in a package that is correct. */
    readonly entries: readonly TermsEntry[]
}

/** The installed packages that have terms. The list is fixed in the build. */
export function declaredTerms(): readonly DeclaredTerms[] {
    const given = slot('core.terms')
    const names = new Set(given.map(entry => entry.package))
    return [...names].map(name => ({
        package: name,
        entries: given.filter(entry => entry.package === name),
    }))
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
async function loadTerms(declared: DeclaredTerms): Promise<PackageTerms | null> {
    try {
        const [entry, ...others] = declared.entries
        // The server knows one version, and nothing tells which text belongs to it
        if (others.length > 0) throw new Error('A package gives more than one entry of terms')
        return checked((await entry.load()).default)
    } catch (error) {
        // The query tries again, and also when the network comes back
        if (isChunkLoadError(error)) throw error
        log.error(CONTEXT, error, { package: declared.package })
        return null
    }
}

const queryOf = (declared: DeclaredTerms) => ({
    queryKey: [CONTEXT, declared.package],
    queryFn: () => loadTerms(declared),
    // A file of the build. It does not change, and one wrong file gives one line in the log
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
    networkMode: 'always' as const,
    refetchOnReconnect: true,
})

interface LoadedTerms {
    data: PackageTerms | null | undefined
    isLoadingError: boolean
}

const loadedOf = (results: LoadedTerms[]) =>
    results.map(({ data, isLoadingError }) => ({ data, isLoadingError }))

/** Loads the files again that are not there, also one whose load does not end. */
export async function retryTerms(): Promise<void> {
    const missing = {
        queryKey: [CONTEXT],
        predicate: ({ state }: { state: { data: unknown } }) => state.data === undefined,
    }
    // A new load would wait for the one that runs
    await publicQueryClient.cancelQueries(missing)
    await publicQueryClient.refetchQueries(missing)
}

/**
 * The terms by the name of the package: undefined while they are not there, and null when the app cannot read them.
 * `failed` has the names of those whose file did not come.
 *
 * An entry of a slot gives nothing without a load, so the version comes with the text. A version in another module would
 * let the two differ, and only the packages with terms wait for this small file.
 */
export function useDeclaredTerms() {
    const declared = useMemo(declaredTerms, [])
    const queries = useMemo(() => declared.map(queryOf), [declared])
    // The terms are the same for each user, and a page above the sign-in asks for them too
    const loaded = useQueries({ queries, combine: loadedOf }, publicQueryClient)
    return useMemo(() => {
        const names = declared.map(terms => terms.package)
        const terms: ReadonlyMap<string, PackageTerms | null | undefined> = new Map(
            names.map((name, index) => [name, loaded[index].data])
        )
        const failed: ReadonlySet<string> = new Set(
            names.filter((_, index) => loaded[index].isLoadingError)
        )
        return { terms, failed }
    }, [declared, loaded])
}
