import { currentDb } from '@tinycld/core/client/lib/data'
import type { SurfaceId } from '@tinycld/core/client/lib/editor/warm/warm-editor-store'
import { create } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'

/**
 * Text that has no other place: the save failed after the editor went to another surface, or the surface neither saves
 * nor keeps a draft. The surface starts with it when it opens again. It is HTML, because a text that cannot be written
 * as Markdown is one of the reasons for a failed save.
 */
const useUnsavedText = create<{ texts: Readonly<Record<SurfaceId, string>> }>()(() => ({
    texts: {},
}))
resetOnUserChange(useUnsavedText)

export const unsavedTextOf = (surfaceId: SurfaceId): string | null =>
    useUnsavedText.getState().texts[surfaceId] ?? null

/** `owner` is the key of the `Db` when the text was typed: a late text must not reach the next user. */
export function keepUnsavedText(owner: string | null, surfaceId: SurfaceId, html: string): void {
    if ((currentDb()?.key ?? null) !== owner) return
    useUnsavedText.setState(({ texts }) => ({ texts: { ...texts, [surfaceId]: html } }))
}

export function dropUnsavedText(surfaceId: SurfaceId): void {
    if (unsavedTextOf(surfaceId) === null) return
    const { [surfaceId]: _dropped, ...texts } = useUnsavedText.getState().texts
    useUnsavedText.setState({ texts })
}
