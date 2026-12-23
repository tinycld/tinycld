import { FerrobaseError, newId } from '@ferrobase/client'
import { useFerrobase, usePackage } from '@ferrobase/client/react'
import { and, createLiveQueryCollection, eq } from '@tanstack/db'
import {
    type FormErrorHandler,
    handleMutationErrorsWithForm,
} from '@tinycld/core/client/lib/errors'
import {
    performMutations,
    useMutation,
    useStagedMutation,
} from '@tinycld/core/client/lib/mutations'
import { useMyLiveQuery } from '@tinycld/core/client/lib/use-my-live-query'
import { UserError } from '@tinycld/core/client/lib/user-error'
import schema from '@tinycld/core/schema'
import type { FieldValues } from 'react-hook-form'

interface LabelInput {
    name: string
    color: string
}

/** `collection` is the address of the collection of the record, such as `widgets/parts`. */
interface AssignmentTarget {
    labelId: string
    recordId: string
    collection: string
}

type Operation = 'create' | 'update' | 'delete' | 'assign' | 'unassign'

const TEXTS: Record<Operation, Record<string, string>> = {
    create: {
        rule_denied: 'You cannot make this label.',
        conflict: 'The label was not saved. Try again.',
    },
    update: {
        rule_denied: 'You cannot change this label.',
        not_found: 'This label does not exist now.',
        conflict: 'The label was not saved. Try again.',
    },
    delete: { rule_denied: 'You cannot change this label.' },
    assign: {
        rule_denied: 'You cannot use this label.',
        conflict: 'This item already has this label.',
    },
    unassign: { rule_denied: 'You cannot change the labels of this item.' },
}

/** The error with a text that a person understands. The message of a rule or an index is a text for a developer. */
function explained(error: unknown, operation: Operation): unknown {
    if (!(error instanceof FerrobaseError)) return error
    const { code, message, field, reason } = error
    // A relation of a package, or its hook, keeps the label. Core cannot know what the user must do there
    const isInUse = operation === 'delete' && (code === 'conflict' || code === 'rejected')
    const text = isInUse ? `This label is in use. ${message}` : TEXTS[operation][code]
    return text === undefined ? error : new FerrobaseError(code, text, undefined, { field, reason })
}

const NO_FORM: FormErrorHandler = { setError: () => {}, getValues: () => ({}) }

/**
 * The writes of labels. Each failure shows a message, so a caller needs no `onError`. A form that makes or changes a
 * label gives itself as `form`, and then gets those errors.
 *
 *     const { assignLabel } = useLabelMutations()
 *     assignLabel.mutate({ labelId, recordId, collection: 'widgets/parts' })
 */
export function useLabelMutations<T extends FieldValues = FieldValues>(form?: FormErrorHandler<T>) {
    const { userId } = useFerrobase()
    const core = usePackage('core')
    const labels = core.collection(schema.labels)
    const assignments = core.collection(schema.label_assignments)

    const showError = (operation: Operation) => (error: unknown) => {
        const isOfForm = operation === 'create' || operation === 'update'
        const options = { operation: `labels.${operation}`, collection: 'core/labels' }
        const show =
            form && isOfForm
                ? handleMutationErrorsWithForm({ ...form, ...options })
                : handleMutationErrorsWithForm({ ...NO_FORM, ...options })
        show(explained(error, operation))
    }

    const requireLabel = (id: string) => {
        if (!labels.has(id)) throw new UserError('This label does not exist now.')
    }

    const createLabel = useMutation({
        /** `isShared` makes a label for each member. Only an owner or an admin may do it, and it is fixed after that. */
        mutationFn: function* ({
            name,
            color,
            isShared = false,
        }: LabelInput & { isShared?: boolean }) {
            const kind = isShared
                ? ({ scope: 'shared', user: null } as const)
                : ({ scope: 'personal', user: userId } as const)
            yield labels.insert({ id: newId(), name, color, ...kind })
        },
        onError: showError('create'),
    })

    const updateLabel = useMutation({
        mutationFn: function* ({ id, name, color }: LabelInput & { id: string }) {
            requireLabel(id)
            yield labels.update(id, draft => {
                draft.name = name
                draft.color = color
            })
        },
        onError: showError('update'),
    })

    const deleteLabel = useMutation({
        mutationFn: function* (id: string) {
            requireLabel(id)
            yield labels.delete(id)
        },
        onError: showError('delete'),
    })

    // One scope: the server must get an unassign after the assign that it takes back. The rows still change at once.
    const scope = { id: `label_assignments.${userId}` }

    // From the store and not from the last render: two calls of one event must see the row of each other
    const loadedAssignment = ({ labelId, recordId, collection }: AssignmentTarget) =>
        assignments.toArray.find(
            row =>
                row.label === labelId &&
                row.record_id === recordId &&
                row.collection === collection &&
                row.user === userId
        )

    const assignLabel = useStagedMutation({
        scope,
        stage: (target: AssignmentTarget) => {
            if (userId === null || loadedAssignment(target)) return
            const { labelId, recordId, collection } = target
            assignments.insert({
                id: newId(),
                label: labelId,
                record_id: recordId,
                collection,
                user: userId,
            })
        },
        onError: showError('assign'),
    })

    /** For a row that no live query holds, such as one of a bulk action. A delete needs the id. */
    async function deleteOnServer({ labelId, recordId, collection }: AssignmentTarget) {
        // Not `queryOnce`: it lets the rows go before the delete, and a delete needs the row in the store
        const held = createLiveQueryCollection({
            query: q =>
                q
                    .from({ row: assignments })
                    .where(({ row }) =>
                        and(
                            eq(row.user, userId),
                            eq(row.collection, collection),
                            eq(row.record_id, recordId),
                            eq(row.label, labelId)
                        )
                    ),
        })
        try {
            const rows = await held.toArrayWhenReady()
            // A row that is not saved yet is of a later assign, which waits for its turn
            const ids = rows.filter(row => !row.$hasPendingWrites).map(({ id }) => id)
            if (ids.length === 0) return
            await performMutations(function* () {
                yield assignments.delete(ids)
            })
        } finally {
            await held.cleanup()
        }
    }

    const unassignLabel = useStagedMutation({
        scope,
        stage: (target: AssignmentTarget) => {
            const row = loadedAssignment(target)
            if (row) assignments.delete(row.id)
            return row !== undefined
        },
        // The next call of the scope waits for it, and a failure goes to `onError`
        onSuccess: async (isDeleted, target) => {
            if (!isDeleted) await deleteOnServer(target)
        },
        onError: showError('unassign'),
    })

    return { createLabel, updateLabel, deleteLabel, assignLabel, unassignLabel }
}

/** The rows that the signed-in user has for a record. `useLabelsForRecord` gives the labels themselves. */
export function useAssignmentsForRecord(recordId: string, collection: string) {
    const assignments = usePackage('core').collection(schema.label_assignments)
    const { data } = useMyLiveQuery(
        (q, { userId }) =>
            q
                .from({ row: assignments })
                .where(({ row }) =>
                    and(
                        eq(row.user, userId),
                        eq(row.collection, collection),
                        eq(row.record_id, recordId)
                    )
                ),
        { queryKey: ['label-assignments', collection, recordId] }
    )
    return data ?? []
}
