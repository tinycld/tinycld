import { newId } from '@ferrobase/client'
import { useFerrobase, useFerrobaseCollection } from '@ferrobase/client/react'
import { and, eq, inArray } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { hasReason, saved, showRefusal } from '@tinycld/core/client/internal/lib/refusals'
import { useDeclaredTerms } from '@tinycld/core/client/internal/lib/terms/declared-terms'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { usePackages } from '@tinycld/core/client/lib/packages'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import schema from '@tinycld/core/schema'
import {
    isDeclined,
    newestDecision,
    type TermsState,
    termsStateOf,
} from '@tinycld/core/shared/internal/lib/terms'
import { useCallback, useMemo } from 'react'

const DECISIONS = { package: 'core', collection: schema.terms_decisions }
type Decision = 'accepted' | 'declined'

/** The decisions of one kind about the packages `names`, live. With no name, no read goes to the server. */
function useDecisions(decision: Decision, names: readonly string[]) {
    const rows = useDb()?.context.collection(DECISIONS)
    const source = names.length > 0 ? rows : undefined
    const {
        data,
        isReady: isSettled,
        isLoadingError,
        isCrashed,
    } = useLiveQuery({
        queryKey: ['terms-decisions', decision, source !== undefined, ...names],
        query: q =>
            source &&
            q
                .from({ row: source })
                .where(({ row }) =>
                    and(eq(row.decision, decision), inArray(row.package, [...names]))
                ),
    })
    const rowsOf = useCallback(
        (name: string) => (data ?? []).filter(row => row.package === name),
        [data]
    )
    const isError = isLoadingError || isCrashed
    return { rowsOf, isReady: source === undefined || (isSettled && !isError), isError }
}

/** The declared terms and the acceptances. Above `DataProvider` there is no acceptance, and nothing waits for one. */
function useTerms() {
    const declared = useDeclaredTerms()
    const names = useMemo(() => [...declared.keys()].sort(), [declared])
    return { declared, names, accepted: useDecisions('accepted', names) }
}

export interface TermsFacts {
    /** The packages that have terms. */
    declared: ReadonlySet<string>
    /** Those whose state the app does not know yet. They are closed, with no limit of time. */
    unknown: ReadonlySet<string>
    /** Those whose present terms nobody accepted, also when the app cannot read the terms. */
    pending: ReadonlySet<string>
    /** The read of the acceptances failed. */
    isError: boolean
}

/** What `gateOf` must know about the terms. To leave closed packages out of a list, use `useOpenPackages`. */
export function useTermsFacts(): TermsFacts {
    const { declared, accepted } = useTerms()
    const { rowsOf, isReady, isError } = accepted
    return useMemo(() => {
        const unknown = new Set<string>()
        const pending = new Set<string>()
        for (const [name, terms] of declared) {
            if (terms === null) pending.add(name)
            else if (terms === undefined || !isReady) unknown.add(name)
            else {
                const newest = newestDecision(rowsOf(name))
                const state = termsStateOf(terms.version, newest?.terms_version ?? null)
                if (state === 'pending') pending.add(name)
            }
        }
        return { declared: new Set(declared.keys()), unknown, pending, isError }
    }, [declared, rowsOf, isReady, isError])
}

export interface PackageTermsEntry {
    package: string
    /** The name for the user. */
    name: string
    version: string
    state: Exclude<TermsState, 'none'>
    /** The owner declined this version. Only an owner and an admin know it. */
    isDeclined: boolean
}

const NO_NAMES: readonly string[] = []

/**
 * Each package with terms that the app can read, and its state. It works only below `DataProvider`. Until `isReady`, a
 * package can be missing, and its state can be wrong.
 */
export function usePackageTermsList(): { entries: PackageTermsEntry[]; isReady: boolean } {
    const { declared, names, accepted } = useTerms()
    const { isAdmin, isReady: isRoleKnown } = useCurrentRole()
    const declined = useDecisions('declined', isAdmin ? names : NO_NAMES)
    const packages = usePackages()
    const entries = useMemo(
        () =>
            [...declared].flatMap(([name, terms]): PackageTermsEntry[] => {
                if (!terms) return []
                const { version } = terms
                const newest = newestDecision(accepted.rowsOf(name))
                const isOpen = termsStateOf(version, newest?.terms_version ?? null) === 'accepted'
                return [
                    {
                        package: name,
                        name: packages.find(entry => entry.name === name)?.nav?.label ?? name,
                        version,
                        state: isOpen ? 'accepted' : 'pending',
                        isDeclined: !isOpen && isDeclined(version, declined.rowsOf(name), newest),
                    },
                ]
            }),
        [declared, accepted.rowsOf, declined.rowsOf, packages]
    )
    const areTermsLoaded = ![...declared.values()].includes(undefined)
    const areDecisionsKnown = accepted.isReady && isRoleKnown && declined.isReady
    return { entries, isReady: names.length === 0 || (areTermsLoaded && areDecisionsKnown) }
}

interface TermsDecisionInput {
    package: string
    /** The version of the text that the owner read. */
    version: string
    decision: Decision
}

/** Another owner accepted at the same time. */
const isAccepted = hasReason('already_accepted')

/** Saves the decision of the owner. The server refuses each other user, and a version that is not the present one. */
export function useTermsDecision({ onDecided }: { onDecided?: () => void } = {}) {
    const { userId } = useFerrobase()
    const decisions = useFerrobaseCollection(DECISIONS)
    const { mutate, isPending } = useMutation({
        mutationKey: ['core', 'terms'],
        mutationFn: async ({ package: name, version, decision }: TermsDecisionInput) => {
            const row = {
                id: newId(),
                package: name,
                terms_version: version,
                decision,
                user: userId ?? '',
                // With no time the row does not count, so the app opens only when the server took the acceptance
                decided_at: null,
            }
            await saved(
                decisions.insert(row),
                error => decision === 'accepted' && isAccepted(error)
            )
        },
        onSuccess: () => onDecided?.(),
        // The texts of the hook are for the user
        onError: showRefusal('core.terms', {
            rule_denied: 'Only the owner can accept or decline the terms of an app.',
        }),
    })
    const decide = (input: TermsDecisionInput): void => mutate(input)
    return { decide, isPending }
}
