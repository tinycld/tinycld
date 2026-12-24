import type { RowKey } from '@tinycld/core/client/internal/lib/stores/search-palette-store'
import type { SearchRow } from '@tinycld/core/shared/lib/search/types'
import { useState } from 'react'

interface SelectedRowOptions {
    /** In the order of the screen. */
    rows: readonly SearchRow[]
    /** The row that the user chose with a key or the pointer. */
    chosen: RowKey | null
    /** Another text for another search. */
    searchId: string
}

export const isSameRow = (a: RowKey | null, b: RowKey | null) =>
    a?.package === b?.package && a?.id === b?.id

/**
 * The row that Enter opens: the one of the user, else the first one. A slower package can put its rows above the first
 * one. The selection then stays on its row, because the user can already press Enter for it.
 */
export function useSelectedRow({ rows, chosen, searchId }: SelectedRowOptions) {
    const [held, setHeld] = useState<{ searchId: string; row: RowKey | null }>({
        searchId,
        row: null,
    })
    const find = (key: RowKey | null) => key && rows.find(row => isSameRow(row, key))
    const kept = held.searchId === searchId ? find(held.row) : null
    const first = kept ?? rows[0]
    // During the render, so that no paint shows the wrong row
    if (held.searchId !== searchId || !isSameRow(held.row, first ?? null)) {
        setHeld({ searchId, row: first ? { package: first.package, id: first.id } : null })
    }
    return find(chosen) ?? first
}
