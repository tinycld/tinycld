import { useFerrobase, usePackage } from '@ferrobase/client/react'
import { and, eq, or } from '@tanstack/db'
import { materialize } from '@tanstack/react-db'
import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { useMyLiveQuery } from '@tinycld/core/client/lib/use-my-live-query'
import schema from '@tinycld/core/schema'
import { useCallback, useMemo } from 'react'

const isDefined = <T>(value: T | undefined): value is T => value !== undefined

function useLabelRows() {
    const labels = usePackage('core').collection(schema.labels)
    const result = useMyLiveQuery(
        (q, { userId }) =>
            q
                .from({ label: labels })
                .where(({ label }) => or(eq(label.scope, 'shared'), eq(label.user, userId)))
                .orderBy(({ label }) => label.name),
        { queryKey: ['labels'] }
    )
    return { ...result, source: labels }
}

export type Label = NonNullable<ReturnType<typeof useLabelRows>['data']>[number]

const NO_LABELS: Label[] = []

/**
 * The shared labels and the own ones of the signed-in user, by name. When `isError` is true, `labels` can be empty or old,
 * and `retry` reads them again.
 */
export function useLabels() {
    const { data, isReady, isLoadingError, isCrashed, collection, source } = useLabelRows()
    const labels = data ?? NO_LABELS
    const labelMap = useMemo(() => new Map(labels.map(label => [label.id, label])), [labels])
    /** Leaves out an id that has no label. */
    const labelsForIds = useCallback(
        (ids: string[]) => ids.map(id => labelMap.get(id)).filter(isDefined),
        [labelMap]
    )
    const retry = () => {
        reloadQuery(source, collection).catch(error => logFailure('core.labels', error))
    }
    return { labels, labelMap, labelsForIds, isReady, isError: isLoadingError || isCrashed, retry }
}

/**
 * Whether the signed-in user may change or delete a label, as the rules of the collection decide it: a personal one only
 * its user, a shared one (`user` is null) only an owner or an admin. Each member may put a shared label on a record.
 */
export function useCanManageLabel() {
    const { userId } = useFerrobase()
    const { isAdmin } = useCurrentRole()
    return useCallback(
        (label: { user: string | null }) => (label.user === null ? isAdmin : label.user === userId),
        [userId, isAdmin]
    )
}

/**
 * The labels that the signed-in user put on a record. `collection` is the address, such as `widgets/parts`. `labelIds`
 * can have an id before `labels` has its label.
 */
export function useLabelsForRecord(recordId: string, collection: string) {
    const core = usePackage('core')
    const assignments = core.collection(schema.label_assignments)
    const allLabels = core.collection(schema.labels)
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
                )
                .select(({ row }) => ({
                    labelId: row.label,
                    label: materialize(
                        q
                            .from({ label: allLabels })
                            .where(({ label }) => eq(label.id, row.label))
                            .findOne()
                    ),
                })),
        { queryKey: ['labels-of-record', collection, recordId] }
    )
    return useMemo(() => {
        const rows = data ?? []
        return {
            labels: rows.map(({ label }) => label).filter(isDefined),
            labelIds: new Set(rows.map(({ labelId }) => labelId)),
        }
    }, [data])
}
