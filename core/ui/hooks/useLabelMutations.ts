import { and, eq } from '@tanstack/db'
import { useAuth } from '@tinycld/core/lib/auth'
import { captureException, errorToString } from '@tinycld/core/lib/errors'
import { mutation, useMutation, useStagedMutation } from '@tinycld/core/lib/mutations'
import { notify } from '@tinycld/core/lib/notify/dispatcher'
import { useStore } from '@tinycld/core/lib/pocketbase'
import { useMyLiveQuery } from '@tinycld/core/lib/use-my-live-query'
import { newRecordId } from 'pbtsdb/core'

const REQUIRED_REFERENCE = /required (relation )?reference/i
const LABEL_IN_USE_MESSAGE =
    'This label is used by AI classification. Remove it from the AI classification labels first.'

type AssignmentTarget = { labelId: string; recordId: string; collection: string }

export function useLabelMutations() {
    const [labelsCollection, assignmentsCollection] = useStore('labels', 'label_assignments')
    const { user } = useAuth()
    const userId = user.id

    // This user's assignments, so unassignLabel can resolve a (label,
    // record, collection) tuple to its row id through pbtsdb instead of a raw
    // pb.collection(...).getFirstListItem/delete.
    const { data: myAssignments = [] } = useMyLiveQuery((query, { userId: uid }) =>
        query
            .from({ label_assignments: assignmentsCollection })
            .where(({ label_assignments }) => eq(label_assignments.user, uid))
    )

    const onError = (error: unknown) => {
        captureException('labels.mutation', error)
    }

    const createLabel = useMutation({
        mutationFn: mutation(function* (data: { name: string; color: string }) {
            yield labelsCollection.insert({
                id: newRecordId(),
                user: userId,
                name: data.name,
                color: data.color,
            })
        }),
        onError,
    })

    const updateLabel = useMutation({
        mutationFn: mutation(function* ({
            id,
            ...data
        }: {
            id: string
            name: string
            color: string
        }) {
            yield labelsCollection.update(id, draft => {
                draft.name = data.name
                draft.color = data.color
            })
        }),
        onError,
    })

    const deleteLabel = useMutation({
        mutationFn: mutation(function* (labelId: string) {
            yield labelsCollection.delete(labelId)
        }),
        onError: (error: unknown) => {
            // PocketBase refuses the delete when a required relation still points
            // at the label; its generic text does not say what to do.
            if (REQUIRED_REFERENCE.test(errorToString(error))) {
                notify.emit({
                    event: 'mutation.error',
                    title: "The label wasn't deleted",
                    body: LABEL_IN_USE_MESSAGE,
                    data: { operation: 'labels.delete', error: errorToString(error) },
                })
                return
            }
            onError(error)
            notify.emit({
                event: 'mutation.error',
                title: 'Something went wrong',
                body: errorToString(error),
                data: { operation: 'labels.delete', error: errorToString(error) },
            })
        },
    })

    // Assign and unassign share one scope, so their requests reach the server
    // in the order the user made them. Without it, removing a label right
    // after adding it sent the DELETE while the create was still in flight:
    // the server answered 404 and the removal rolled back, leaving the label
    // on. The rows still change at once.
    const assignmentScope = { id: `label_assignments.${userId}` }

    const assignLabel = useStagedMutation({
        scope: assignmentScope,
        stage: ({ labelId, recordId, collection }: AssignmentTarget) => {
            assignmentsCollection.insert({
                id: newRecordId(),
                label: labelId,
                record_id: recordId,
                collection,
                user: userId,
            })
        },
        onError,
    })

    const unassignLabel = useStagedMutation({
        scope: assignmentScope,
        stage: ({ labelId, recordId, collection }: AssignmentTarget) => {
            const assignment = myAssignments.find(
                a => a.label === labelId && a.record_id === recordId && a.collection === collection
            )
            if (assignment) assignmentsCollection.delete(assignment.id)
        },
        onError,
    })

    return { createLabel, updateLabel, deleteLabel, assignLabel, unassignLabel }
}

export function useAssignmentsForRecord(recordId: string, collection: string) {
    const [assignmentsCollection] = useStore('label_assignments')

    const { data: assignments } = useMyLiveQuery((query, { userId }) =>
        query
            .from({ label_assignments: assignmentsCollection })
            .where(({ label_assignments }) =>
                and(
                    eq(label_assignments.record_id, recordId),
                    eq(label_assignments.collection, collection),
                    eq(label_assignments.user, userId)
                )
            )
    )

    return assignments ?? []
}
