import { FerrobaseError, newId, writeMutations } from '@ferrobase/client'
import { useFerrobase, usePackage } from '@ferrobase/client/react'
import { and, createTransaction, eq } from '@tanstack/db'
import { isSameRow } from '@tinycld/core/client/internal/lib/classifier/same-rows'
import { isFormGone } from '@tinycld/core/client/internal/lib/gone-forms'
import { explained, showRefusal } from '@tinycld/core/client/internal/lib/refusals'
import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import {
    MIN_TAXONOMY_LABELS,
    sameNameKey,
    type TaxonomyFormValues,
    type TaxonomyRowValues,
} from '@tinycld/core/client/lib/classifier/taxonomy-schema'
import {
    type FormErrorHandler,
    handleMutationErrorsWithForm,
    logFailure,
} from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useMyLiveQuery } from '@tinycld/core/client/lib/use-my-live-query'
import { UserError } from '@tinycld/core/client/lib/user-error'
import { DEFAULT_LABEL_COLOR } from '@tinycld/core/client/ui/color-picker'
import schema from '@tinycld/core/schema'
import { useMemo } from 'react'

/** `org`: the labels of the organization, which only an owner or an admin writes. `personal`: those of the user. */
export type TaxonomyScope = 'org' | 'personal'

export interface TaxonomySave extends TaxonomyFormValues {
    /**
     * The rows that the form started from. The save removes only a row that was in them, and writes only the values that
     * differ from them, so it keeps what another person changed since then. A row that another person removed comes back
     * only when it differs from them.
     */
    loaded: readonly TaxonomyRowValues[]
}

const OPERATION = 'classifier.taxonomy'
const TEXTS = {
    rule_denied: 'You cannot change these labels.',
    not_found: 'Someone else removed one of these labels. Try again.',
    invalid_row: 'Someone else removed one of these labels. Try again.',
    conflict: 'The labels were not saved. Try again.',
}
// The label of the other person is not on the screen: a form with changes does not follow the server
const NAME_TAKEN = 'Someone else added this label. Change this name or remove this row.'

/**
 * The labels from which the classifier chooses for a package, live, and their save. `app` is the name of the package.
 * With `form`, the form gets the errors of a save; without it, they are messages. It works only below `DataProvider`.
 *
 *     const { rows, isReady, save } = useTaxonomy('widgets', 'personal', { setError, getValues })
 *     save.mutate({ rows: values.rows, loaded: rows })
 */
export function useTaxonomy(
    app: string,
    scope: TaxonomyScope,
    form?: Pick<FormErrorHandler<TaxonomyFormValues>, 'setError' | 'getValues'>
) {
    const { connection, userId } = useFerrobase()
    const core = usePackage('core')
    const taxonomy = core.collection(schema.classifier_labels)
    const labels = core.collection(schema.labels)
    const isOrg = scope === 'org'

    const found = useMyLiveQuery(
        (q, me) =>
            q
                .from({ row: taxonomy })
                .where(({ row }) =>
                    and(eq(row.app, app), eq(row.scope, isOrg ? 'organization' : me.userId))
                )
                .orderBy(({ row }) => row.position),
        { queryKey: ['taxonomy', app, scope] }
    )
    // A save looks for a label with the name of a new row in them
    const foundLabels = useMyLiveQuery(
        (q, me) =>
            q
                .from({ label: labels })
                .where(({ label }) =>
                    isOrg
                        ? eq(label.scope, 'shared')
                        : and(eq(label.scope, 'personal'), eq(label.user, me.userId))
                ),
        { queryKey: ['taxonomy-labels', scope] }
    )
    const queries = [found, foundLabels]
    const isError = queries.some(query => query.isLoadingError || query.isCrashed)
    const isReady = userId !== null && !isError && queries.every(query => query.isReady)

    // The same object until a row changes: a form starts again from it
    const { data } = found
    const rows = useMemo(
        () =>
            (data ?? []).map(row => ({
                id: row.id,
                labelId: row.label,
                name: row.name,
                assignWhen: row.assign_when,
                autoAction: row.auto_action ?? false,
            })),
        [data]
    )

    /** The rows as they are now, and not as in the last render. */
    const storedRows = () => {
        const ownScope = isOrg ? 'organization' : userId
        return taxonomy.toArray.filter(row => row.app === app && row.scope === ownScope)
    }
    const storedLabels = () =>
        labels.toArray.filter(label =>
            isOrg ? label.scope === 'shared' : label.scope === 'personal' && label.user === userId
        )

    /** Gives a new row its label: a free one of the scope with this name, or a new one. */
    function labelFor(name: string, used: Set<string>) {
        const free = storedLabels().find(
            label => !used.has(label.id) && sameNameKey(label.name) === sameNameKey(name)
        )
        const label = free ?? { id: newId(), name }
        if (free === undefined) {
            const owner = isOrg
                ? ({ scope: 'shared', user: null } as const)
                : ({ scope: 'personal', user: userId } as const)
            labels.insert({ ...label, color: DEFAULT_LABEL_COLOR, ...owner })
        }
        used.add(label.id)
        return label
    }

    /** One request for all: a refusal leaves no label without its row. */
    function write(given: TaxonomySave) {
        if (!isReady) throw new UserError('The labels did not load. Try again.')
        const { loaded } = given
        const stored = new Map(storedRows().map(row => [row.id, row]))
        const next = rowsToWrite(given, stored)
        // The form counted its rows, also those that the save leaves out
        if (next.length < MIN_TAXONOMY_LABELS) throw new UserError(tooFewText(given, next))
        const nextIds = new Set(next.map(({ id }) => id))
        const removed = loaded.map(({ id }) => id).filter(id => !nextIds.has(id) && stored.has(id))
        for (const id of removed) stored.delete(id)

        const newNames = newNamesOf(next, loaded, stored)
        const wanted = new Set(newNames.values())
        // Another row of the save takes the name that this row has now
        const inTheWay = new Set(
            [...stored.values()]
                .filter(({ id, name }) => newNames.has(id) && wanted.has(name))
                .map(({ id }) => id)
        )

        const transaction = createTransaction({
            mutationFn: ({ transaction: { mutations, createdAt, sequenceNumber } }) => {
                // The server checks the unique names after each write, and a transaction has only one write for a row. So
                // a row in the way first gets a name that nobody has, in the same request.
                const steps = mutations
                    .filter(({ key }) => inTheWay.has(String(key)))
                    .map(mutation => ({ ...mutation, changes: { name: newId() } }))
                const all = [...steps, ...mutations]
                return writeMutations(connection)({
                    transaction: { mutations: all, createdAt, sequenceNumber },
                })
            },
        })
        return transaction.mutate(() => {
            if (removed.length > 0) taxonomy.delete(removed)
            for (const [position, row] of next.entries()) {
                if (!stored.has(row.id)) continue
                const before = loaded.find(({ id }) => id === row.id)
                taxonomy.update(row.id, draft => {
                    if (row.name !== before?.name) draft.name = row.name
                    if (row.assignWhen !== before?.assignWhen) draft.assign_when = row.assignWhen
                    if (row.autoAction !== before?.autoAction) draft.auto_action = row.autoAction
                    draft.position = position
                })
            }
            // After the updates, which can make a name free
            const used = new Set([...stored.values()].map(row => row.label))
            for (const [position, row] of next.entries()) {
                if (stored.has(row.id)) continue
                const label = labelFor(row.name, used)
                taxonomy.insert({
                    id: row.id,
                    app,
                    // As the label has it, so that both show the same text
                    name: label.name.trim(),
                    label: label.id,
                    assign_when: row.assignWhen,
                    auto_action: row.autoAction,
                    position,
                    user: isOrg ? null : userId,
                    scope: isOrg ? 'organization' : userId,
                })
            }
        })
    }

    /** The id of the row whose name another person took since the form started. The server does not name it. */
    function idOfTaken(error: unknown, given: TaxonomySave) {
        if (!(error instanceof FerrobaseError && error.reason === 'duplicate_label')) return
        const { loaded } = given
        const stored = new Map(storedRows().map(row => [row.id, row]))
        const next = rowsToWrite(given, stored)
        const newNames = newNamesOf(next, loaded, stored)
        const nextIds = new Set(next.map(({ id }) => id))
        const removed = new Set(loaded.map(({ id }) => id).filter(id => !nextIds.has(id)))
        const others = [...stored.values()].filter(
            ({ id }) => !newNames.has(id) && !removed.has(id)
        )
        const taken = next.find(
            ({ id, name }) =>
                newNames.has(id) &&
                others.some(other => sameNameKey(other.name) === sameNameKey(name))
        )
        return taken?.id
    }

    const save = useMutation({
        mutationFn: write,
        onError: (error, values) => {
            if (form === undefined) {
                showRefusal(OPERATION, TEXTS)(error)
                return
            }
            const { setError, getValues } = form
            const taken = idOfTaken(error, values)
            // Where the row is now: the user can move and remove rows during the save
            const place = getValues().rows.findIndex(({ id }) => id === taken)
            if (place !== -1 && !isFormGone(setError)) {
                setError(`rows.${place}.name`, { type: 'server', message: NAME_TAKEN })
                return
            }
            handleMutationErrorsWithForm({
                setError,
                getValues,
                operation: OPERATION,
                rootMessage: true,
            })(explained(error, TEXTS))
        },
    })

    /** Reads again after a failure. */
    const retry = async (): Promise<void> => {
        try {
            await reloadQuery(taxonomy, found.collection)
            await reloadQuery(labels, foundLabels.collection)
        } catch (error) {
            logFailure(OPERATION, error)
        }
    }

    return { rows, isReady, isError, retry, save }
}

/** The rows of the save, without those that another person removed and this user did not change. */
function rowsToWrite({ rows, loaded }: TaxonomySave, stored: ReadonlyMap<string, unknown>) {
    const before = new Map(loaded.map(row => [row.id, row]))
    return rows.filter(row => stored.has(row.id) || !isSameRow(row, before.get(row.id)))
}

/** Says which rows of the form are gone: the form still shows them. */
function tooFewText({ rows }: TaxonomySave, next: readonly TaxonomyRowValues[]) {
    const gone = rows.filter(row => !next.includes(row)).map(({ name }) => `“${name}”`)
    const cause = gone.length > 0 ? `Someone else removed ${gone.join(' and ')}. ` : ''
    return `${cause}Add another label: the list needs at least ${MIN_TAXONOMY_LABELS}.`
}

/** The names that the save writes, by the id of the row: of each row to make, and of each row that got another name. */
function newNamesOf(
    next: readonly TaxonomyRowValues[],
    loaded: readonly TaxonomyRowValues[],
    stored: ReadonlyMap<string, unknown>
) {
    const names = new Map(loaded.map(({ id, name }) => [id, name]))
    return new Map(
        next
            .filter(({ id, name }) => !stored.has(id) || names.get(id) !== name)
            .map(({ id, name }) => [id, name])
    )
}
