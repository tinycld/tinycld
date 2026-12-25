import { createContext, useContext, useLayoutEffect, useRef } from 'react'
import { useIsInLayer } from './escape'
import { noteAutoFocusField } from './user-field'

/**
 * True inside content that a cover holds out of play while it stays mounted
 * (the package terms cover over a closed package's screens). Such content must
 * not come up over the cover or over other content by itself: a Dialog or Sheet
 * it opens stays closed, its shortcuts are not registered, and its text inputs
 * take no keys, until the cover goes.
 *
 * The value belongs to each navigator route, not to the active one: a closed
 * route that stays mounted while the user is on an open route is still covered
 * there, because it can keep rendering.
 */
const CoveredContext = createContext(false)

export const CoveredProvider = CoveredContext.Provider

/**
 * The package a navigator route belongs to. A package directory with a
 * `_layout` is one route named by its slug; one without a layout gives a route
 * per file (`slug/index`, `slug/[id]`).
 */
export const packageOfRoute = (routeName: string) => routeName.split('/')[0] ?? routeName

/** True for a navigator route whose content is closed (`closed` holds the closed package slugs). */
export const isRouteCovered = (routeName: string, closed: ReadonlySet<string>) =>
    closed.has(packageOfRoute(routeName))

/** True inside covered content. */
export function useIsCovered(): boolean {
    return useContext(CoveredContext)
}

const AbandonedContext = createContext(false)

export const AbandonedProvider = AbandonedContext.Provider

/**
 * True inside an overlay that the user left for another page while its owner
 * kept it open (a save on its way). It is hidden, does not show again, and
 * goes when the owner closes it. See `useCloseOnNavigate`.
 */
export function useIsAbandoned(): boolean {
    return useContext(AbandonedContext)
}

/**
 * An overlay's `isOpen`, held closed while its owner is covered. In an
 * abandoned overlay it stays open: it is hidden there, and only an open one
 * asks its owner to close.
 */
export function useOpenUnlessCovered(isOpen: boolean): boolean {
    const isCovered = useIsCovered()
    const isAbandoned = useIsAbandoned()
    return isOpen && (!isCovered || isAbandoned)
}

interface InputFocusProps {
    autoFocus?: boolean
    editable?: boolean
}

/**
 * A text input's `autoFocus` and `editable`, held off while it is covered. A
 * hardware keyboard (iOS) sends no keyboard event that could take the focus
 * back, so a covered input must not take keys at all.
 */
export function coveredInputProps(isCovered: boolean, props: InputFocusProps): InputFocusProps {
    if (isCovered) return { autoFocus: false, editable: false }
    return { autoFocus: props.autoFocus, editable: props.editable }
}

/** `coveredInputProps` for the input's own cover state. Each field of the kit calls it. */
export function useCoveredInputProps(props: InputFocusProps): InputFocusProps {
    const focusProps = coveredInputProps(useIsCovered(), props)
    useNoteAutoFocus(focusProps.autoFocus === true && focusProps.editable !== false)
    return focusProps
}

/**
 * `autoFocus` acts only at the mount. A layout effect: all of a commit run before the passive effects, which give the
 * focus to a heading, also to one that is before the field in the tree.
 */
function useNoteAutoFocus(isAsked: boolean): void {
    const atMount = useRef(isAsked)
    const isInLayer = useRef(useIsInLayer())
    useLayoutEffect(() => {
        if (atMount.current) noteAutoFocusField(isInLayer.current)
    }, [])
}
