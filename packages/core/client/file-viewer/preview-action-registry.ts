import type { PreviewAction } from '@tinycld/core/client/file-viewer/types'

/** It runs in the render of the preview, so it is a hook and can call other hooks. */
export type PreviewActionFactory = () => PreviewAction

const factories = new Map<string, PreviewActionFactory>()

/**
 * Adds a button to each preview. Call it at the top of a client module of the package. When two packages give the same
 * `id`, the last call wins, and the button keeps the place of the first one.
 */
export function registerPreviewAction(id: string, factory: PreviewActionFactory): void {
    factories.set(id, factory)
}

/**
 * In the order of the first calls. Call each one in each render, because they are hooks. The list grows when the slot
 * `core.previews` loads, and a component must call the same hooks in each render. So mount the component that calls them
 * when `usePreviewsReady` is true, and keep the list of its first render: `useState(getPreviewActionFactories)`.
 */
export function getPreviewActionFactories(): PreviewActionFactory[] {
    return [...factories.values()]
}
