import { FerrobaseError, MAX_WRITE_WAIT_MS, newId } from '@ferrobase/client'
import { useFerrobase, usePackage } from '@ferrobase/client/react'
import { and, createLiveQueryCollection, eq, type Transaction } from '@tanstack/db'
import { showErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import {
    explained,
    hasCode,
    isGone,
    type RefusalTexts,
    saved,
    showRefusal,
    textOfUse,
} from '@tinycld/core/client/internal/lib/refusals'
import {
    type FormErrorHandler,
    handleMutationErrorsWithForm,
} from '@tinycld/core/client/lib/errors'
import { useMutation, useStagedMutation } from '@tinycld/core/client/lib/mutations'
import { saveNewRecord } from '@tinycld/core/client/lib/new-record'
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

const TEXTS: Record<Operation, RefusalTexts> = {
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
    assign: { rule_denied: 'You cannot use this label.' },
    unassign: { rule_denied: 'You cannot change the labels of this item.' },
}

interface FoundRows {
    toArrayWhenReady(): Promise<{ id: string; $hasPendingWrites: boolean }[]>
    cleanup(): Promise<void>
}

/**
 * Deletes the rows of a live query that nobody else holds. Not `queryOnce`: it lets the rows go before the delete, and a
 * delete needs the row in the store.
 */
async function deleteFound(found: FoundRows, remove: (ids: string[]) => Transaction) {
    try {
        const rows = await inTime(found.toArrayWhenReady())
        // A row that is not saved yet is of a later call, which waits for its turn
        const ids = rows.filter(row => !row.$hasPendingWrites).map(({ id }) => id)
        if (ids.length > 0) await saved(remove(ids), isGone)
    } finally {
        await found.cleanup()
    }
}

/** Gives a load the time limit of a write. Without it, a load waits for the server with no end. */
function inTime<T>(load: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout>
    const limit = new Promise<never>((_, reject) => {
        const end = () => reject(new FerrobaseError('offline', 'The rows did not come in time'))
        timer = setTimeout(end, MAX_WRITE_WAIT_MS)
    })
    return Promise.race([load, limit]).finally(() => clearTimeout(timer))
}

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
        const inUse = operation === 'delete' ? textOfUse(error) : null
        if (inUse !== null) {
            showErrorNotice({
                title: 'This label is in use',
                body: inUse,
                operation: 'labels.delete',
            })
            return
        }
        const isOfForm = operation === 'create' || operation === 'update'
        const texts = TEXTS[operation]
        if (!form || !isOfForm) {
            showRefusal(`labels.${operation}`, texts)(error)
            return
        }
        const options = { operation: `labels.${operation}`, collection: 'core/labels' }
        handleMutationErrorsWithForm({ ...form, ...options })(explained(error, texts))
    }

    const changeLabel = ({ id, name, color }: LabelInput & { id: string }) =>
        labels.update(id, draft => {
            draft.name = name
            draft.color = color
        })

    const createLabel = useMutation({
        /**
         * `id` is that of `useNewRecordId`: the same one for each try of a form. `isShared` makes a label for each member.
         * Only an owner or an admin may do it, and it is fixed after that.
         */
        mutationFn: ({
            id,
            name,
            color,
            isShared = false,
        }: LabelInput & { id: string; isShared?: boolean }) => {
            const kind = isShared
                ? ({ scope: 'shared', user: null } as const)
                : ({ scope: 'personal', user: userId } as const)
            return saveNewRecord(labels, id, {
                insert: () => labels.insert({ id, name, color, ...kind }),
                change: () => changeLabel({ id, name, color }),
            })
        },
        onError: showError('create'),
    })

    const updateLabel = useMutation({
        mutationFn: function* (input: LabelInput & { id: string }) {
            if (!labels.has(input.id)) throw new UserError('This label does not exist now.')
            yield changeLabel(input)
        },
        onError: showError('update'),
    })

    /** A label that is not loaded is gone, or no live query holds it. Only the server knows which. */
    const findLabel = (id: string) =>
        createLiveQueryCollection({
            query: q => q.from({ label: labels }).where(({ label }) => eq(label.id, id)),
        })

    const deleteLabel = useMutation({
        mutationFn: (id: string) => {
            const remove = (ids: string[]) => labels.delete(ids)
            return labels.has(id) ? saved(remove([id]), isGone) : deleteFound(findLabel(id), remove)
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
        // The label is on the record already
        isDoneBy: hasCode('conflict'),
        onError: showError('assign'),
    })

    /** For a row that no live query holds, such as one of a bulk action. A delete needs the id. */
    const findAssignment = ({ labelId, recordId, collection }: AssignmentTarget) =>
        createLiveQueryCollection({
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

    const unassignLabel = useStagedMutation({
        scope,
        stage: (target: AssignmentTarget) => {
            const row = loadedAssignment(target)
            if (row) assignments.delete(row.id)
            return row !== undefined
        },
        isDoneBy: isGone,
        // The next call of the scope waits for it, and a failure goes to `onError`
        onSuccess: async (isDeleted, target) => {
            if (isDeleted) return
            const remove = (ids: string[]) => assignments.delete(ids)
            await deleteFound(findAssignment(target), remove)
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
