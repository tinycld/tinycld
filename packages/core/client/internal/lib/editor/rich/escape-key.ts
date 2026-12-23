import { Extension } from '@tiptap/core'
import { Plugin } from '@tiptap/pm/state'

export interface EscapeKeyOptions {
    /** Returns true when it took the key. */
    onEscape: () => boolean
}

/** Gives the Escape key to a callback. The list of a trigger, such as the one of `@`, comes first and closes with it. */
export const EscapeKey = Extension.create<EscapeKeyOptions>({
    name: 'escapeKey',
    // After each other plugin that takes keys. The default is 100.
    priority: 1,

    addOptions() {
        return { onEscape: () => false }
    },

    addProseMirrorPlugins() {
        const { onEscape } = this.options
        return [
            new Plugin({
                props: {
                    handleKeyDown(_view, event) {
                        if (event.key !== 'Escape' || !onEscape()) return false
                        // The page can close a panel with the same key
                        event.stopPropagation()
                        return true
                    },
                },
            }),
        ]
    },
})
