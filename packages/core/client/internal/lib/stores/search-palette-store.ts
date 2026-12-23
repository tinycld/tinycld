import { create } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'
import { chipsToText } from '@tinycld/core/shared/internal/lib/search/chip-text'

interface SearchPaletteState {
    isOpen: boolean
    text: string
    /** The id of the row, not its index: the rows move when a slower package answers. */
    selectedRowId: string | null
    /** Opens the search, with the package that the user looks at as a chip. */
    open: (packageName: string | null) => void
    close: () => void
    setText: (value: string) => void
    setSelectedRowId: (id: string | null) => void
}

const CLOSED = { isOpen: false, text: '', selectedRowId: null }

// Not saved: a restored search would open a dialog that the user did not ask for
export const useSearchPaletteStore = create<SearchPaletteState>()(set => ({
    ...CLOSED,
    open: packageName =>
        set({
            isOpen: true,
            text: packageName ? chipsToText([packageName]) : '',
            selectedRowId: null,
        }),
    close: () => set(CLOSED),
    // The selected row can be absent from the new result
    setText: value => set({ text: value, selectedRowId: null }),
    setSelectedRowId: id => set({ selectedRowId: id }),
}))
resetOnUserChange(useSearchPaletteStore)
