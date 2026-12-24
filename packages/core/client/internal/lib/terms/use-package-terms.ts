import { newId } from '@ferrobase/client'
import { useFerrobase, useFerrobaseCollection } from '@ferrobase/client/react'
import { and, eq, inArray } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { loadAppAgain } from '@tinycld/core/client/internal/lib/app-updates'
import { showErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import {
    type MissingReads,
    readMissing,
    useMissingRead,
} from '@tinycld/core/client/internal/lib/missing-reads'
import { hasReason, saved, showRefusal } from '@tinycld/core/client/internal/lib/refusals'
import {
    retryTerms,
    useDeclaredTerms,
} from '@tinycld/core/client/internal/lib/terms/declared-terms'
import {
    noteAccepted,
    wasAccepted,
} from '@tinycld/core/client/internal/lib/terms/known-acceptances'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { errorToString, logFailure } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { type InstalledPackage, usePackages } from '@tinycld/core/client/lib/packages'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import schema from '@tinycld/core/schema'
import {
    isDeclined,
    newestDecision,
    type TermsState,
    termsStateOf,
} from '@tinycld/core/shared/internal/lib/terms'
import { useCallback, useEffect, useMemo } from 'react'

const OPERATION = 'core.terms'

const DECISIONS = { package: 'core', collection: schema.terms_decisions }
export type Decision = 'accepted' | 'declined'

/** The decisions of one kind about the packages `names`, live. With no name, no read goes to the server. */
function useDecisions(decision: Decision, names: readonly string[]) {
    const rows = useDb()?.context.collection(DECISIONS)
    const source = names.length > 0 ? rows : undefined
    const {
        data,
        isReady: isSettled,
        isLoadingError,
        isCrashed,
        collection: query,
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
    const isReady = source === undefined || (isSettled && !isError)

    useMissingRead(missingReads, { source, query, isReady })
    return { rowsOf, isReady, isError }
}

const missingReads: MissingReads = new Set()

/** Reads again what the app does not know about the terms: the texts and the decisions. */
export async function retryMissingTerms(): Promise<void> {
    try {
        await Promise.all([retryTerms(), readMissing(missingReads)])
    } catch (error) {
        logFailure(OPERATION, error)
    }
}

/** The declared terms and the acceptances. Above `DataProvider` there is no acceptance, and nothing waits for one. */
function useTerms() {
    const { terms: declared, failed } = useDeclaredTerms()
    const names = useMemo(() => [...declared.keys()].sort(), [declared])
    return { declared, failed, names, accepted: useDecisions('accepted', names) }
}

export interface TermsFacts {
    /** The packages that have terms. */
    declared: ReadonlySet<string>
    /**
     * Those whose state the app does not know yet. They are closed, with no limit of time. A package that the app knew as
     * accepted is not in it, also when the app lost the decisions after that.
     */
    unknown: ReadonlySet<string>
    /** Those of `unknown` that wait for a read that failed. */
    failed: ReadonlySet<string>
    /**
     * Those whose present terms nobody accepted, also when the app cannot read the terms. A package that the app knew as
     * accepted is not in it, also after an acceptance of another version.
     */
    pending: ReadonlySet<string>
}

/** What `gateOf` must know about the terms. To leave closed packages out of a list, use `useOpenPackages`. */
export function useTermsFacts(): TermsFacts {
    const db = useDb()
    const { declared, failed: failedTexts, accepted } = useTerms()
    const { rowsOf, isReady, isError } = accepted
    const { facts, known } = useMemo(() => {
        const unknown = new Set<string>()
        const failed = new Set<string>()
        const pending = new Set<string>()
        const known = new Set<string>()
        for (const [name, terms] of declared) {
            if (terms === null) {
                pending.add(name)
                continue
            }
            if (wasAccepted(db, name)) continue
            if (terms === undefined || !isReady) {
                unknown.add(name)
                if (isError || failedTexts.has(name)) failed.add(name)
            } else {
                const newest = newestDecision(rowsOf(name))
                const state = termsStateOf(terms.version, newest?.terms_version ?? null)
                if (state === 'pending') pending.add(name)
                else known.add(name)
            }
        }
        return { facts: { declared: new Set(declared.keys()), unknown, failed, pending }, known }
    }, [db, declared, failedTexts, rowsOf, isReady, isError])
    useEffect(() => {
        if (db !== null) noteAccepted(db, known)
    }, [db, known])
    return facts
}

export interface PackageTermsEntry {
    package: string
    /** The name for the user. */
    name: string
    version: string
    /** Markdown. It comes with the version, so the text that the owner accepts is always there. */
    body: string
    state: Exclude<TermsState, 'none'>
    /** The owner declined this version. Only an owner and an admin know it. */
    isDeclined: boolean
}

const nameForUser = (packages: readonly InstalledPackage[], name: string): string =>
    packages.find(entry => entry.name === name)?.nav?.label ?? name

/** The name of an app for the user. */
export const useAppName = (name: string): string => nameForUser(usePackages(), name)

const NO_NAMES: readonly string[] = []

/**
 * Each package with terms that the app can read, and its state. It works only below `DataProvider`. Until
 * `areDecisionsKnown`, a state can be wrong. Until `isReady`, a package can also be missing.
 */
export function usePackageTermsList() {
    const db = useDb()
    const { declared, failed, names, accepted } = useTerms()
    const role = useCurrentRole()
    const declined = useDecisions('declined', role.isAdmin ? names : NO_NAMES)
    const packages = usePackages()
    const entries = useMemo(
        () =>
            [...declared].flatMap(([name, terms]): PackageTermsEntry[] => {
                if (!terms) return []
                const { version, body } = terms
                const newest = newestDecision(accepted.rowsOf(name))
                // As the gate: an old native app would offer `Agree` for a version that the server does not take now
                const isOpen =
                    wasAccepted(db, name) ||
                    termsStateOf(version, newest?.terms_version ?? null) === 'accepted'
                return [
                    {
                        package: name,
                        name: nameForUser(packages, name),
                        version,
                        body,
                        state: isOpen ? 'accepted' : 'pending',
                        isDeclined: !isOpen && isDeclined(version, declined.rowsOf(name), newest),
                    },
                ]
            }),
        [db, declared, accepted.rowsOf, declined.rowsOf, packages]
    )
    /** Those whose terms are wrong. Nobody can accept them. */
    const unreadable = useMemo(
        () =>
            [...declared.keys()]
                .filter(name => declared.get(name) === null)
                .map(name => ({ package: name, name: nameForUser(packages, name) })),
        [declared, packages]
    )
    const isRoleKnown = role.isReady && !role.isError
    const areDecisionsKnown = accepted.isReady && isRoleKnown && declined.isReady
    const areTextsLoaded = ![...declared.values()].includes(undefined)
    const hasFailed = failed.size > 0 || accepted.isError || declined.isError || role.isError

    /** Reads again what is missing. */
    const retry = async (): Promise<void> => {
        const roleRead = isRoleKnown ? undefined : role.retry()
        await Promise.all([retryMissingTerms(), roleRead])
    }
    return {
        entries,
        unreadable,
        areDecisionsKnown,
        isReady: names.length === 0 || (areTextsLoaded && areDecisionsKnown),
        isError: names.length > 0 && hasFailed,
        retry,
    }
}

interface TermsDecisionInput {
    package: string
    /** The version of the text that the owner read. */
    version: string
    decision: Decision
}

/** Another owner accepted at the same time. */
const isAccepted = hasReason('already_accepted')

/** The server has another version of the terms than this app, which is then of another build. */
const isOutdated = hasReason('not_current')

// The texts of the hook of the server are for the user
const refuse = showRefusal(OPERATION, {
    rule_denied: 'Only the owner can accept or decline the terms of an app.',
})

function tell(error: unknown): void {
    if (!isOutdated(error)) {
        refuse(error)
        return
    }
    showErrorNotice({
        title: 'This app is not up to date',
        body: errorToString(error),
        operation: OPERATION,
        action: { label: 'Load again', onPress: () => void loadAppAgain() },
    })
}

/**
 * Saves the decision of the owner. The server refuses each other user, and a version that is not the present one.
 * `onDecided` does not run after the component is gone: the user is then on another page.
 */
export function useTermsDecision({ onDecided }: { onDecided?: (decision: Decision) => void } = {}) {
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
        onError: tell,
    })
    const decide = (input: TermsDecisionInput): void =>
        mutate(input, { onSuccess: () => onDecided?.(input.decision) })
    return { decide, isPending }
}
