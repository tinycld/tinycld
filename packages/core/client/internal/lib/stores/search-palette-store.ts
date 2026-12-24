import { create } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'
import { chipsToText } from '@tinycld/core/shared/internal/lib/search/chip-text'
import type { SearchRow } from '@tinycld/core/shared/lib/search/types'

/** Names one row of the search. An id is unique only in its package. */
export type RowKey = Pick<SearchRow, 'package' | 'id'>

interface SearchPaletteState {
    isOpen: boolean
    text: string
    /** The row that the user chose. Not its index: the rows move when a slower package answers. */
    selected: RowKey | null
    /** Opens the search, with the package that the user looks at as a chip. */
    open: (packageName: string | null) => void
    close: () => void
    setText: (value: string) => void
    select: (row: RowKey) => void
}

const CLOSED = { isOpen: false, text: '', selected: null }

// Not saved: a restored search would open a dialog that the user did not ask for
export const useSearchPaletteStore = create<SearchPaletteState>()(set => ({
    ...CLOSED,
    open: packageName =>
        set({
            isOpen: true,
            text: packageName ? chipsToText([packageName]) : '',
            selected: null,
        }),
    close: () => set(CLOSED),
    // The selected row can be absent from the new result
    setText: value => set({ text: value, selected: null }),
    select: row => set({ selected: { package: row.package, id: row.id } }),
}))
resetOnUserChange(useSearchPaletteStore)
