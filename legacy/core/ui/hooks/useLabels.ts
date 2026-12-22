import { and, eq, or } from '@tanstack/db'
import { useAuth } from '@tinycld/core/lib/auth'
import { useStore } from '@tinycld/core/lib/pocketbase'
import { useCurrentRole } from '@tinycld/core/lib/use-current-role'
import { useMyLiveQuery } from '@tinycld/core/lib/use-my-live-query'
import { useCallback, useMemo } from 'react'

type LabelInfo = { id: string; name: string; color: string }

export function useLabels() {
    const [labelsCollection] = useStore('labels')

    const { data: allLabels } = useMyLiveQuery((query, { userId }) =>
        query
            .from({ labels: labelsCollection })
            .where(({ labels }) => or(eq(labels.user, ''), eq(labels.user, userId)))
    )

    const labels = allLabels ?? []

    const labelMap = useMemo(() => {
        const map = new Map<string, LabelInfo>()
        for (const l of labels) map.set(l.id, l)
        return map
    }, [labels])

    const labelsForIds = useCallback(
        (ids: string[]) => ids.map(id => labelMap.get(id)).filter((l): l is LabelInfo => l != null),
        [labelMap]
    )

    return { labels, labelMap, labelsForIds }
}

// Whether the signed-in user may rename or delete a label, as the labels
// collection rules decide it: a personal label only by its owner, a shared one
// (user = '') only by an owner or admin, because a change reaches everybody.
// Every member may still apply a shared label.
export function useCanManageLabel() {
    const { user } = useAuth()
    const { isAdmin } = useCurrentRole()
    return useCallback(
        (label: { user: string }) => label.user === user.id || (label.user === '' && isAdmin),
        [user.id, isAdmin]
    )
}

export function useLabelsForRecord(recordId: string, collection: string) {
    const [assignmentsCollection, labelsCollection] = useStore('label_assignments', 'labels')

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

    // The same scope as useLabels() above — org labels plus mine — not the whole
    // collection. An unfiltered read here pulled every user's personal labels
    // and discarded all but this record's, and the identical predicate means
    // react-db folds the two into one live collection.
    const { data: allLabels } = useMyLiveQuery((query, { userId }) =>
        query
            .from({ labels: labelsCollection })
            .where(({ labels }) => or(eq(labels.user, ''), eq(labels.user, userId)))
    )

    const labels = useMemo(() => {
        if (!assignments || !allLabels) return []
        const labelMap = new Map<string, LabelInfo>()
        for (const l of allLabels) labelMap.set(l.id, l)
        return assignments.map(a => labelMap.get(a.label)).filter((l): l is LabelInfo => l != null)
    }, [assignments, allLabels])

    const labelIds = useMemo(
        () => new Set<string>(assignments?.map(a => a.label) ?? []),
        [assignments]
    )

    return { labels, labelIds }
}
