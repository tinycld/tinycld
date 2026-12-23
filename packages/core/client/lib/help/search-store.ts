import { create } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'

interface HelpSearchState {
    isOpen: boolean
    query: string
    selectedIndex: number
    open: () => void
    close: () => void
    /** For the shortcut and a button that both open and close the search. */
    toggle: () => void
    setQuery: (query: string) => void
    setSelectedIndex: (index: number) => void
}

const EMPTY = { query: '', selectedIndex: 0 }

/** The search of the help: the shortcut, a menu and a button of a toolbar open it. Each opening starts with no text. */
export const useHelpSearchStore = create<HelpSearchState>()(set => ({
    isOpen: false,
    ...EMPTY,
    open: () => set({ isOpen: true, ...EMPTY }),
    close: () => set({ isOpen: false, ...EMPTY }),
    toggle: () => set(({ isOpen }) => ({ isOpen: !isOpen, ...EMPTY })),
    setQuery: query => set({ query, selectedIndex: 0 }),
    setSelectedIndex: selectedIndex => set({ selectedIndex }),
}))
resetOnUserChange(useHelpSearchStore)
