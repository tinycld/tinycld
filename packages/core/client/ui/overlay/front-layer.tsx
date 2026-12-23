import { create } from '@tinycld/core/client/lib/store'
import { type ReactNode, useId, useLayoutEffect } from 'react'
import { Platform, View } from 'react-native'

/**
 * What a screen reader can reach on native while a layer covers the page: the front layer, and what always stays on top
 * (the toasts, the notice of the connection). On web, `inert-siblings.ts` does this.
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
    const isFront = useLayers(state => frontOf(state)?.id === id)
    useLayoutEffect(() => {
        if (Platform.OS !== 'web' && isOpen) put({ id, place })
    }, [isOpen, id, place])
    useLayoutEffect(() => {
        if (isOpen) return () => remove(id)
    }, [isOpen, id])
    return Platform.OS === 'web' ? undefined : hiddenWhen(!isFront)
}

const NONE: readonly LayerPlace[] = []

/** The props for a part of the page that hides behind a layer. `holds`: the places inside the part. */
export function useBehindLayer(holds: readonly LayerPlace[] = NONE) {
    const isBehind = useLayers(state => {
        const front = frontOf(state)
        return front !== undefined && !holds.includes(front.place)
    })
    return Platform.OS === 'web' ? undefined : hiddenWhen(isBehind)
}

interface BehindLayerProps {
    holds?: readonly LayerPlace[]
    className?: string
    children: ReactNode
}

/** `useBehindLayer` for content that has no view of its own. Web gets no view. */
export function BehindLayer({ holds, className = 'flex-1', children }: BehindLayerProps) {
    const behind = useBehindLayer(holds)
    if (Platform.OS === 'web') return children
    return (
        <View className={className} {...behind}>
            {children}
        </View>
    )
}
