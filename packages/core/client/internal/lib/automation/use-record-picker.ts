import { slot } from 'ferrobase:packages'
import { schemas } from 'ferrobase:packages/schemas'
import { useCollectionByName } from '@ferrobase/client/react'
import { useQuery } from '@tanstack/react-query'
import {
    CORE_PICKERS,
    checkedPickers,
} from '@tinycld/core/client/internal/lib/automation/record-choices'
import { useAreAppsKnown, useOpenPackages } from '@tinycld/core/client/internal/lib/closed-packages'
import { publicQueryClient } from '@tinycld/core/client/internal/lib/public-query-client'
import { loadSlotData } from '@tinycld/core/client/internal/lib/slot-loads'
import type { RecordPicker } from '@tinycld/core/client/lib/automation/record-pickers'

/**
 * `none`: no picker names this collection, so the user types an id. `unavailable`: the package of the collection is not
 * here, or it is closed for this user, so no name can show.
 */
export type PickerOfTarget =
    | { state: 'ready'; picker: RecordPicker }
    | { state: 'none' | 'loading' | 'unavailable' }
    | { state: 'error'; retry: () => void }

const packageOf = (entry: { package: string }) => entry.package

/** How to list and name the records of the collection. */
export function useRecordPicker(target: string): PickerOfTarget {
    const isPresent = useCollectionByName(target) !== undefined
    const [pkg = ''] = target.includes('/') ? target.split('/') : []
    const entries = slot('core.recordPickers').filter(entry => entry.package === pkg)
    const open = useOpenPackages(entries, packageOf)
    const areAppsKnown = useAreAppsKnown()
    const { data, isFetching, refetch } = useQuery(
        {
            queryKey: ['core.recordPickers', pkg],
            queryFn: async () => {
                const [entry] = open
                return entry
                    ? loadSlotData(entry, (of, value) => checkedPickers(of, value, schemas))
                    : null
            },
            enabled: open.length > 0,
            networkMode: 'always',
        },
        publicQueryClient
    )
    const ofCore = CORE_PICKERS[target]
    if (!isPresent) return { state: 'unavailable' }
    if (ofCore) return { state: 'ready', picker: ofCore }
    if (entries.length === 0) return { state: 'none' }
    if (open.length === 0) return { state: areAppsKnown ? 'unavailable' : 'loading' }
    if (data === undefined || (data === null && isFetching)) return { state: 'loading' }
    if (data === null) return { state: 'error', retry: () => void refetch() }
    const picker = Object.hasOwn(data, target) ? data[target] : undefined
    return picker ? { state: 'ready', picker } : { state: 'none' }
}
