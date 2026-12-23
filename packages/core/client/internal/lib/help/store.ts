import type { HelpTopicId } from '@tinycld/core/client/lib/help/types'
import { create } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'

interface HelpState {
    isOpen: boolean
    /** What the drawer shows: one topic, or the list of the topics of a package. */
    mode: 'topic' | 'package'
    topicId: HelpTopicId | null
    packageName: string | null
    /** The package whose list the user came from. Null for a topic that a link or the search opened: no way back. */
    cameFrom: string | null
    open: (id: HelpTopicId) => void
    openPackage: (name: string) => void
    /** Opens a topic from the list of its package, so that `back` returns to the list. */
    navigateToTopic: (id: HelpTopicId) => void
    back: () => void
    close: () => void
}

/** The help drawer. Other code opens it with the functions of `client/lib/help/open-help`. */
export const useHelpStore = create<HelpState>()((set, get) => ({
    isOpen: false,
    mode: 'topic',
    topicId: null,
    packageName: null,
    cameFrom: null,
    open: id =>
        set({ isOpen: true, mode: 'topic', topicId: id, packageName: null, cameFrom: null }),
    openPackage: name =>
        set({ isOpen: true, mode: 'package', packageName: name, topicId: null, cameFrom: null }),
    navigateToTopic: id =>
        set({ isOpen: true, mode: 'topic', topicId: id, cameFrom: get().packageName }),
    back: () => {
        const { cameFrom } = get()
        if (cameFrom === null) return
        set({ mode: 'package', packageName: cameFrom, topicId: null, cameFrom: null })
    },
    // The rest stays: the drawer still shows its title and its body while it moves out
    close: () => set({ isOpen: false }),
}))
resetOnUserChange(useHelpStore)
