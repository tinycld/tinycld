import { useFerrobase, usePackage } from '@ferrobase/client/react'
import { inArray } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import type {
    PickerReasons,
    PickerUse,
    RecordPickers,
} from '@tinycld/core/client/lib/automation/record-pickers'
import schema from '../schema'

/** An action writes a gizmo, so it takes only an own one. A condition takes each one. */
function useOwnGizmoReasons(ids: readonly string[], use: PickerUse): PickerReasons | null {
    const { userId } = useFerrobase()
    const gizmos = usePackage('automationstub').collection(schema.gizmos)
    const isAsked = use === 'action' && ids.length > 0
    const { data, isReady } = useLiveQuery({
        queryKey: ['stub-gizmo-owners', isAsked ? ids.join() : ''],
        query: q =>
            isAsked
                ? q.from({ gizmo: gizmos }).where(({ gizmo }) => inArray(gizmo.id, [...ids]))
                : null,
    })
    if (!isAsked) return {}
    if (!isReady) return null
    const others = (data ?? []).filter(gizmo => gizmo.owner !== userId)
    return Object.fromEntries(others.map(gizmo => [gizmo.id, 'You can only watch this gizmo.']))
}

/** The rule builder names a gizmo by its title, and shows its twin below it. */
const pickers: RecordPickers = {
    'automationstub/gizmos': {
        orderBy: 'title',
        name: ({ title }) => String(title ?? ''),
        search: 'title',
        within: 'twin',
        detail: (_gizmo, twin) => (twin ? `Twin of ${String(twin.title)}` : ''),
        useReasons: useOwnGizmoReasons,
    },
}

export default pickers
