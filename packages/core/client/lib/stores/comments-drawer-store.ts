import { create } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'

/** The document whose comments show. Two packages can have a record with the same id. */
interface CommentsTarget {
    package: string
    targetId: string
}

interface CommentsDrawerState {
    isOpen: boolean
    target: CommentsTarget | null
    /** The thread that the drawer scrolls to and marks. */
    focusedThreadId: string | null
    /** With `threadId`, the drawer shows that thread. */
    open: (args: CommentsTarget & { threadId?: string }) => void
    focusThread: (threadId: string | null) => void
    /** The target stays, so the content does not change while the drawer slides away. */
    close: () => void
    reset: () => void
}

/**
 * Which comments show. One drawer is open at a time.
 *
 *     const isOpen = useCommentsDrawerStore(s => s.isOpen && s.target?.targetId === documentId)
 */
export const useCommentsDrawerStore = create<CommentsDrawerState>()((set, _get, store) => ({
    isOpen: false,
    target: null,
    focusedThreadId: null,
    open: ({ package: name, targetId, threadId }) =>
        set({
            isOpen: true,
            target: { package: name, targetId },
            focusedThreadId: threadId ?? null,
        }),
    focusThread: focusedThreadId => set({ focusedThreadId }),
    close: () => set({ isOpen: false, focusedThreadId: null }),
    reset: () => set(store.getInitialState()),
}))
resetOnUserChange(useCommentsDrawerStore)
