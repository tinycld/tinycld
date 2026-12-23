import type { UseRichEditorOptions } from '@tinycld/core/client/internal/lib/editor/rich/options'
import type { TriggerConfig } from '@tinycld/core/client/lib/editor/rich/triggers'

/** The configuration of the surface that has the editor. The editor reads `current` and builds itself from it. */
export interface SurfaceOptions {
    /** For a new holder. It tells no listener: the new generation of the store does that. */
    begin(options: UseRichEditorOptions): void
    /** The options of the next render of the holder. The first text stays as it was at `begin`. */
    update(options: UseRichEditorOptions): void
    current(): UseRichEditorOptions
    subscribe(listener: () => void): () => void
}

const triggerData = ({ onStateChange: _callback, render: _render, ...data }: TriggerConfig) => data

/** What the editor reads as a value. It tells two renders of the same options from a real change. */
function dataOf({ collab, triggers, ...options }: UseRichEditorOptions): string {
    return JSON.stringify([
        { ...options, initialContent: undefined, contentFormat: undefined },
        // A function has no JSON. The editor needs to know only if there is one.
        Object.entries(options).map(([name, value]) => typeof value === 'function' && name),
        triggers?.map(triggerData),
        [collab?.field, collab?.user],
    ])
}

const isSame = (a: UseRichEditorOptions, b: UseRichEditorOptions) =>
    a.collab?.document === b.collab?.document &&
    a.collab?.awareness === b.collab?.awareness &&
    dataOf(a) === dataOf(b)

/**
 * The options as the editor gets them. A surface makes new callbacks at each render, so these call the ones of the last
 * render. `latest` is of one holder: a late event of its editor does not reach the next holder.
 */
function forwarded(latest: { options: UseRichEditorOptions }): UseRichEditorOptions {
    const { options } = latest
    const { onSubmitShortcut, onEscape, onFocus, onBlur, onImageDrop, triggers } = options
    return {
        ...options,
        onSubmitShortcut: onSubmitShortcut && (() => latest.options.onSubmitShortcut?.()),
        onEscape: onEscape && (() => latest.options.onEscape?.() ?? false),
        onFocus: onFocus && (() => latest.options.onFocus?.()),
        onBlur: onBlur && (() => latest.options.onBlur?.()),
        onImageDrop: onImageDrop && ((files, pos) => latest.options.onImageDrop?.(files, pos)),
        triggers: triggers?.map(trigger => ({
            ...trigger,
            onStateChange: state =>
                latest.options.triggers?.find(({ id }) => id === trigger.id)?.onStateChange(state),
        })),
    }
}

export function createSurfaceOptions(): SurfaceOptions {
    let latest: { options: UseRichEditorOptions } = { options: {} }
    let current: UseRichEditorOptions = {}
    const listeners = new Set<() => void>()

    return {
        begin(options) {
            latest = { options }
            current = forwarded(latest)
        },
        update(options) {
            const { initialContent, contentFormat } = latest.options
            const last = latest.options
            latest.options = { ...options, initialContent, contentFormat }
            if (isSame(last, latest.options)) return
            current = forwarded(latest)
            for (const listener of [...listeners]) listener()
        },
        current: () => current,
        subscribe(listener) {
            listeners.add(listener)
            return () => {
                listeners.delete(listener)
            }
        },
    }
}
