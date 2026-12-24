import { type SlotEntry, slot } from 'ferrobase:packages'
import { registerPreviewAction } from '@tinycld/core/client/file-viewer/preview-action-registry'
import { registerPreview, registerShareEditor } from '@tinycld/core/client/file-viewer/registry'
import type { PreviewContribution } from '@tinycld/core/client/file-viewer/types'
import { lazyPart } from '@tinycld/core/client/internal/file-viewer/lazy-part'
import { log } from '@tinycld/core/client/lib/logger'
import { create } from '@tinycld/core/client/lib/store'

const SLOT = 'core.previews'

type Entry = SlotEntry<PreviewContribution>

/**
 * True when each entry of the slot gave its answer. An entry that failed also counts: its files then have the viewer of
 * core. It never goes back to false, so an open file stays while a failed entry loads again.
 */
export const useGivenPreviewsStore = create<{ isReady: boolean }>()(() => ({
    isReady: slot(SLOT).length === 0,
}))

const registered = new Set<Entry>()
let running: Promise<void> | null = null

/** Puts what the packages give in the slot into the registries. A later call loads only the entries that failed. */
export function loadGivenPreviews(): Promise<void> {
    running ??= registerMissing().finally(() => {
        running = null
    })
    return running
}

async function registerMissing(): Promise<void> {
    const missing = slot(SLOT).filter(entry => !registered.has(entry))
    // All of them before the first one registers: the order of the slot decides, and not the order of the answers
    const answers = await Promise.all(
        missing.map(async entry => ({ entry, contribution: await contributionOf(entry) }))
    )
    for (const { entry, contribution } of answers) {
        if (contribution === null) continue
        register(contribution)
        registered.add(entry)
    }
    useGivenPreviewsStore.setState({ isReady: true })
}

async function contributionOf(entry: Entry): Promise<PreviewContribution | null> {
    try {
        return (await entry.load()).default
    } catch (error) {
        log.error('core.slot', error, { slot: entry.slot, package: entry.package })
        return null
    }
}

function register({ previews = {}, shareEditors = {}, actions = {} }: PreviewContribution): void {
    for (const [pattern, { load, htmlCss }] of Object.entries(previews)) {
        registerPreview(pattern, { preview: lazyPart(load), htmlCss })
    }
    for (const [mimeType, { load }] of Object.entries(shareEditors)) {
        registerShareEditor(mimeType, { component: lazyPart(load) })
    }
    for (const [id, factory] of Object.entries(actions)) registerPreviewAction(id, factory)
}
