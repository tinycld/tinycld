import { type SlotEntry, slot } from 'ferrobase:packages'
import type {
    PreviewAction,
    PreviewContribution,
    PreviewRegistryEntry,
    Previews,
    RenderedHtmlAddress,
    ShareEditorEntry,
} from '@tinycld/core/client/file-viewer/types'
import { DEFAULT_PREVIEWS } from '@tinycld/core/client/internal/file-viewer/default-previews'
import { isDocumentHeldBack } from '@tinycld/core/client/internal/file-viewer/document-hold'
import { lazyPart } from '@tinycld/core/client/internal/file-viewer/lazy-part'
import { pickPreview } from '@tinycld/core/client/internal/file-viewer/pick-preview'
import { heldBackPreview } from '@tinycld/core/client/internal/file-viewer/previews/held-back-previews'
import { inTime } from '@tinycld/core/client/internal/lib/time-limit'
import { isRecord } from '@tinycld/core/client/lib/errors'
import { log } from '@tinycld/core/client/lib/logger'
import { create } from '@tinycld/core/client/lib/store'
import { plainMimeType } from '@tinycld/core/shared/internal/lib/mime-type'

const SLOT = 'core.previews'
const LOAD_LIMIT_MS = 10_000

type Entry = SlotEntry<PreviewContribution>

/** What one entry gives, or what all the code gave that registered itself. */
interface Parts {
    previews: Map<string, PreviewRegistryEntry>
    shareEditors: Map<string, ShareEditorEntry>
    renderedHtml: Map<string, RenderedHtmlAddress>
    actions: Map<string, () => PreviewAction>
}

const noParts = (): Parts => ({
    previews: new Map(),
    shareEditors: new Map(),
    renderedHtml: new Map(),
    actions: new Map(),
})

/** `useAction` is a hook of a package. `PreviewActions` calls it. */
export interface GivenAction {
    id: string
    useAction: () => PreviewAction
}

interface PreviewsState {
    /**
     * True when each entry of the slot gave its answer or failed. The files of a failed entry then have the viewer of
     * core. It never goes back to false, so an open file stays while a failed entry loads again.
     */
    isReady: boolean
    previews: Previews
    renderedHtmlFor: (mimeType: string) => RenderedHtmlAddress | undefined
    actions: readonly GivenAction[]
}

const registered = noParts()
const given = new Map<Entry, Parts>()

/** The slot has the order, and not the time of the answers. So an entry that loads late has the place that it always has. */
function combine(): Omit<PreviewsState, 'isReady'> {
    const all = [registered, ...slot(SLOT).flatMap(entry => given.get(entry) ?? [])]
    const previews = new Map(all.flatMap(parts => [...parts.previews]))
    const shareEditors = new Map(all.flatMap(parts => [...parts.shareEditors]))
    const renderedHtml = new Map(all.flatMap(parts => [...parts.renderedHtml]))
    const actions = new Map(all.flatMap(parts => [...parts.actions]))
    const previewFor = (mimeType: string): PreviewRegistryEntry => {
        const entry = pickPreview(mimeType, previews, DEFAULT_PREVIEWS)
        if (!isDocumentHeldBack() || !renderedHtml.has(plainMimeType(mimeType))) return entry
        const ofCore = pickPreview(mimeType, new Map(), DEFAULT_PREVIEWS)
        // The package gives the document only for a print, so nothing is held back
        if (entry === ofCore) return entry
        // The CSS stays for a print
        return { ...entry, preview: heldBackPreview(ofCore.preview) }
    }
    return {
        previews: {
            previewFor,
            shareEditorFor: mimeType => shareEditors.get(plainMimeType(mimeType)),
        },
        renderedHtmlFor: mimeType => renderedHtml.get(plainMimeType(mimeType)),
        actions: [...actions].map(([id, useAction]) => ({ id, useAction })),
    }
}

export const usePreviewsStore = create<PreviewsState>()(() => ({
    isReady: slot(SLOT).length === 0,
    ...combine(),
}))

/** For code that gives a part itself, with no slot. */
export function registerParts(add: (parts: Parts) => void): void {
    add(registered)
    usePreviewsStore.setState(combine())
}

let running: Promise<void> | null = null

/** Loads what the packages give in the slot. A later call loads only the entries that failed. */
export function loadGivenPreviews(): Promise<void> {
    running ??= loadMissing().finally(() => {
        running = null
    })
    return running
}

async function loadMissing(): Promise<void> {
    const missing = slot(SLOT).filter(entry => !given.has(entry))
    await Promise.all(missing.map(loadEntry))
    usePreviewsStore.setState({ isReady: true })
}

/** It never rejects: an entry that fails must not stop the others. */
async function loadEntry(entry: Entry): Promise<void> {
    try {
        // The limit ends only the wait: an answer that comes later is still taken, for the next file that opens
        await inTime(take(entry), LOAD_LIMIT_MS, () => new Error('The entry did not load in time'))
    } catch (error) {
        // The load of an earlier try answered in the time of this one
        if (given.has(entry)) return
        log.error('core.slot', error, { slot: entry.slot, package: entry.package })
    }
}

async function take(entry: Entry): Promise<void> {
    const parts = partsOf((await entry.load()).default)
    // After the limit, a second load can answer too. The first one stays, because an open file has its components.
    if (given.has(entry)) return
    given.set(entry, parts)
    usePreviewsStore.setState(combine())
}

/** The types of a package say nothing about a package that was built with others, so each part is checked here. */
function partsOf(contribution: PreviewContribution): Parts {
    const value: unknown = contribution
    if (!isRecord(value)) throw new Error('The default export of the entry is no object')
    const { previews = {}, shareEditors = {}, renderedHtml = {}, actions = {} } = contribution
    const parts = noParts()
    for (const [pattern, { load, htmlCss }] of Object.entries(previews)) {
        const preview = lazyPart(checked(load, `previews['${pattern}'].load`))
        parts.previews.set(plainMimeType(pattern), { preview, htmlCss })
    }
    for (const [mimeType, { load }] of Object.entries(shareEditors)) {
        const component = lazyPart(checked(load, `shareEditors['${mimeType}'].load`))
        parts.shareEditors.set(plainMimeType(mimeType), { component })
    }
    for (const [mimeType, address] of Object.entries(renderedHtml)) {
        const name = `renderedHtml['${mimeType}']`
        parts.renderedHtml.set(plainMimeType(mimeType), checked(address, name))
    }
    for (const [id, useAction] of Object.entries(actions)) {
        parts.actions.set(id, checked(useAction, `actions['${id}']`))
    }
    return parts
}

function checked<Part>(part: Part, name: string): Part {
    if (typeof part !== 'function') throw new Error(`${name} of the entry is no function`)
    return part
}
