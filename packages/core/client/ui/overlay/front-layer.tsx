import { create } from '@tinycld/core/client/lib/store'
import { useId, useLayoutEffect, useState } from 'react'
import { Platform } from 'react-native'
import type { OverlayHostName } from './host'

/**
 * Which layers are open, and where each one is drawn. A sheet takes its host from it (`useSheetHost`).
 *
 * It is also what a screen reader can reach on native while a layer covers the page: the front layer, and the notices,
 * which are in a host above it. On web, `inert-siblings.ts` does this.
 *
 * React Native has no `inert`, and the two platforms hide a view with all that is in it. The `sheet` host is inside the
 * frame of the app, so the frame cannot hide as one: each part says which layers are drawn inside it, and it hides only
 * while the front layer is none of these. `accessibilityViewIsModal` is not enough: it is for iOS only, and it hides
 * only the siblings of its view.
 */

/** Where a layer is drawn: in an overlay host, in the portal of a Drawer, or in the page (the sidebar of a phone). */
export type LayerPlace = 'root' | 'sheet' | 'drawer' | 'page'

interface Layer {
    id: string
    place: LayerPlace
}

interface LayersState {
    /** The open layers that cover the page, the front one last. */
    layers: readonly Layer[]
}

const useLayers = create<LayersState>()(() => ({ layers: [] }))

const frontOf = ({ layers }: LayersState) => layers.at(-1)

/** A layer that only changes its place keeps its order: a sheet moves to the root host when the frame goes. */
function put(layer: Layer) {
    useLayers.setState(({ layers }) => ({
        layers: layers.some(({ id }) => id === layer.id)
            ? layers.map(other => (other.id === layer.id ? layer : other))
            : [...layers, layer],
    }))
}

function remove(id: string) {
    useLayers.setState(({ layers }) => ({ layers: layers.filter(layer => layer.id !== id) }))
}

/**
 * For a view that hides. Never collapsed: React Native drops a plain view from the native tree, and it would move all the
 * content (an editor, a focused input) into a new one when the view first hides.
 */
const hiddenWhen = (isHidden: boolean) =>
    ({ collapsable: false, 'aria-hidden': isHidden || undefined }) as const

/**
 * Puts a layer in front of the page while `isOpen`. Gives the props for its outermost view: they hide the layer below
 * another one, and while it goes away.
 */
export function useFrontLayer(isOpen: boolean, place: LayerPlace) {
    const id = useId()
    // On web the layer does not need it, so nothing renders for it
    const isFront = useLayers(state => Platform.OS !== 'web' && frontOf(state)?.id === id)
    useLayoutEffect(() => {
        if (isOpen) put({ id, place })
    }, [isOpen, id, place])
    useLayoutEffect(() => {
        if (isOpen) return () => remove(id)
    }, [isOpen, id])
    return Platform.OS === 'web' ? undefined : hiddenWhen(!isFront)
}

/** Whether a layer covers the page. */
export const useIsPageCovered = () => useLayers(({ layers }) => layers.length > 0)

export const isPageCovered = (): boolean => useLayers.getState().layers.length > 0

/** Calls `listener` one time, when the front layer of now is no more in front. Gives the function that ends the wait. */
export function onFrontLayerChange(listener: () => void): () => void {
    const id = frontOf(useLayers.getState())?.id
    const stop = useLayers.subscribe(state => {
        if (frontOf(state)?.id === id) return
        stop()
        listener()
    })
    return stop
}

/**
 * Notes the open layers now. The function that it gives says if a layer that opened after this call is in front. For a
 * move of the focus in a later frame: a layer that only goes does not stop the move, a new one does.
 */
export function watchNewFrontLayer(): () => boolean {
    const before = new Set(useLayers.getState().layers.map(({ id }) => id))
    return () => {
        const front = frontOf(useLayers.getState())
        return front !== undefined && !before.has(front.id)
    }
}

/** Calls `listener` one frame after the last layer goes: the page is hidden from a screen reader until then. */
export function onPageUncovered(listener: () => void): () => void {
    return useLayers.subscribe(({ layers }, before) => {
        if (layers.length === 0 && before.layers.length > 0) requestAnimationFrame(listener)
    })
}

/** The `sheet` host is in the frame of the app, and these are above the frame. */
const ABOVE_THE_FRAME: readonly LayerPlace[] = ['root', 'drawer']

/**
 * The host of a sheet: `sheet`, or `root` when a layer above the frame is open as the sheet opens. The sheet then draws
 * above that layer. It keeps the host until its next open, because another host mounts its content again and a typed text
 * would go away. So `isOpen` is the answer of the owner: a sheet that hides below another page is still open.
 *
 * In a layout effect: a layer that closes in the same commit is gone by then. Until `isChosen`, the content must not
 * render, or it would mount in one host and then in the other one.
 */
export function useSheetHost(isOpen: boolean) {
    const [choice, setChoice] = useState<{ host: OverlayHostName; isChosen: boolean }>({
        host: 'sheet',
        isChosen: false,
    })
    useLayoutEffect(() => {
        // The sheet slides out in the host that it has
        if (!isOpen)
            return setChoice(now => (now.isChosen ? { host: now.host, isChosen: false } : now))
        const { layers } = useLayers.getState()
        const isCovered = layers.some(({ place }) => ABOVE_THE_FRAME.includes(place))
        setChoice({ host: isCovered ? 'root' : 'sheet', isChosen: true })
    }, [isOpen])
    return choice
}

const NONE: readonly LayerPlace[] = []

/** The props for a part of the page that hides behind a layer. `holds`: the places inside the part. */
export function useBehindLayer(holds: readonly LayerPlace[] = NONE) {
    const isBehind = useLayers(state => {
        if (Platform.OS === 'web') return false
        const front = frontOf(state)
        return front !== undefined && !holds.includes(front.place)
    })
    return Platform.OS === 'web' ? undefined : hiddenWhen(isBehind)
}
