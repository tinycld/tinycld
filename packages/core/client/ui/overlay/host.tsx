import {
    createContext,
    type ReactNode,
    useCallback,
    useContext,
    useEffect,
    useId,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    useSyncExternalStore,
} from 'react'
import { createPortal } from 'react-dom'
import { Platform, StyleSheet, View, type ViewInstance } from 'react-native'
import { useCarriedValues, withCarriedValues } from './carried-contexts'
import { useErrorRelay } from './error-relay'
import { FocusPark } from './focus-holder'
import {
    applyInertSiblings,
    clearInertSiblings,
    inertExemptionEpoch,
    subscribeInertExemptions,
} from './inert-siblings'
import { contentUser, keepUntilBlur, staysUntilBlur } from './kept-content'
import { useIsModalLayerOpen } from './layer-stack'

/**
 * Where a floating layer renders.
 *
 * `root` is the app root: dialogs, and on web every popover and menu. `sheet`
 * is the mobile chrome's content region, which ends at the top of the tab
 * bar — a bottom sheet rests on the bottom edge of ITS host, so rendering it
 * there is what keeps it above the bar. A sheet falls back to `root` when no
 * sheet host is mounted (desktop, a public share page). `notices` is above
 * the root host, and only for what the user must see and press above each
 * layer: the messages and the notice of the connection.
 *
 * Popovers and menus on native use an RN `Modal` (see PopoverLayer): a
 * full-screen, status-bar-translucent Modal shares `measureInWindow`'s
 * coordinate space and stacks above every host, also above the notices. On
 * Android that Modal is in the root host, only to go after its blur.
 */
export type OverlayHostName = 'root' | 'sheet' | 'notices'

interface HostItem {
    id: string
    node: ReactNode
}

interface HostActions {
    registerHost: (host: OverlayHostName, node: HTMLElement | null) => void
    unregisterHost: (host: OverlayHostName) => void
    mount: (host: OverlayHostName, id: string, node: ReactNode) => void
    /** `user`: the `contentUser()` of the last content. */
    unmount: (host: OverlayHostName, id: string, user: number) => void
    /** Notes where a portal for the `sheet` host is, from its first passive effect until the answer is called. */
    settle: (host: OverlayHostName, id: string) => () => void
}

const NO_IDS: ReadonlySet<string> = new Set()

const without = (ids: ReadonlySet<string>, id: string) =>
    ids.has(id) ? new Set([...ids].filter(other => other !== id)) : ids

interface HostState {
    /** Which hosts are mounted right now. */
    hosts: Partial<Record<OverlayHostName, true>>
    /** The portals in the `sheet` host. */
    inSheet: ReadonlySet<string>
    /** The portals that were in the root host when the `sheet` host came. They stay there. */
    keptInRoot: ReadonlySet<string>
    /** Web: the DOM element a host renders into. */
    domNodes: Partial<Record<OverlayHostName, HTMLElement>>
}

/** Native: the elements each host currently renders. */
type HostItems = Partial<Record<OverlayHostName, HostItem[]>>

// Three contexts, not one. A portal publishing its content on native writes
// `items`; if that write reached the portal itself through a shared context,
// the portal would re-render, republish, and loop. Actions never change,
// host state changes only when a host mounts, and only OverlayHost reads
// items.
const ActionsContext = createContext<HostActions | null>(null)
const StateContext = createContext<HostState | null>(null)
const ItemsContext = createContext<HostItems>({})

/**
 * Mounts the registry, the root host and the one of the notices. Wrap the app once, above every
 * screen; MobileLayout mounts the `sheet` host inside its content region.
 */
export function OverlayProvider({ children }: { children: ReactNode }) {
    const [hosts, setHosts] = useState<HostState['hosts']>({})
    const [domNodes, setDomNodes] = useState<HostState['domNodes']>({})
    const [items, setItems] = useState<HostItems>({})
    const [inSheet, setInSheet] = useState(NO_IDS)
    const [keptInRoot, setKeptInRoot] = useState(NO_IDS)
    // A ref: only the arrival of the `sheet` host reads it. That is before the
    // passive effects of its commit, so a portal that mounts together with the
    // host is not in it yet, and goes to the host.
    const inRoot = useRef(new Set<string>())
    // Android: the items whose portal is gone, until the blur of their field is sent
    const leaving = useRef(new Map<string, { host: OverlayHostName; stay: () => void }>())

    const actions = useMemo<HostActions>(() => {
        const removeItem = (host: OverlayHostName, id: string) =>
            setItems(prev => {
                const list = prev[host]
                if (!list?.some(item => item.id === id)) return prev
                return { ...prev, [host]: list.filter(item => item.id !== id) }
            })
        // StrictMode mounts a portal two times, and a portal can go to another host. Its content must not be there twice.
        const comeBack = (host: OverlayHostName, id: string) => {
            const left = leaving.current.get(id)
            if (!left) return
            left.stay()
            leaving.current.delete(id)
            if (left.host !== host) removeItem(left.host, id)
        }
        return {
            registerHost: (host, node) => {
                setHosts(prev => (prev[host] ? prev : { ...prev, [host]: true }))
                if (host === 'sheet' && inRoot.current.size > 0) {
                    const kept = [...inRoot.current]
                    setKeptInRoot(prev => new Set([...prev, ...kept]))
                }
                if (node) {
                    setDomNodes(prev => (prev[host] === node ? prev : { ...prev, [host]: node }))
                }
            },
            unregisterHost: host => {
                setHosts(prev => {
                    if (!prev[host]) return prev
                    const { [host]: _gone, ...rest } = prev
                    return rest
                })
                setDomNodes(prev => {
                    if (!prev[host]) return prev
                    const { [host]: _gone, ...rest } = prev
                    return rest
                })
            },
            mount: (host, id, node) => {
                comeBack(host, id)
                setItems(prev => {
                    const list = prev[host] ?? []
                    const existing = list.find(item => item.id === id)
                    // The same element again is a no-op; that is what stops a
                    // republish from cascading.
                    if (existing?.node === node) return prev
                    const next = existing
                        ? list.map(item => (item.id === id ? { id, node } : item))
                        : [...list, { id, node }]
                    return { ...prev, [host]: next }
                })
            },
            unmount: (host, id, user) => {
                if (!staysUntilBlur(user)) return removeItem(host, id)
                const stay = keepUntilBlur(() => {
                    leaving.current.delete(id)
                    removeItem(host, id)
                })
                leaving.current.set(id, { host, stay })
            },
            settle: (host, id) => {
                if (host === 'sheet') {
                    setInSheet(prev => new Set([...prev, id]))
                    return () => setInSheet(prev => without(prev, id))
                }
                inRoot.current.add(id)
                return () => {
                    inRoot.current.delete(id)
                    setKeptInRoot(prev => without(prev, id))
                }
            },
        }
    }, [])
    const state = useMemo<HostState>(
        () => ({ hosts, domNodes, inSheet, keptInRoot }),
        [hosts, domNodes, inSheet, keptInRoot]
    )

    return (
        <ActionsContext.Provider value={actions}>
            <StateContext.Provider value={state}>
                <ItemsContext.Provider value={items}>
                    <ModalInertGate domNodes={domNodes} />
                    <FocusPark />
                    {children}
                    <OverlayHost name="root" />
                    {/* The last one: native draws in the order of the tree */}
                    <OverlayHost name="notices" />
                </ItemsContext.Provider>
            </StateContext.Provider>
        </ActionsContext.Provider>
    )
}

/**
 * Holds the rest of the document out of play while a modal layer is open.
 *
 * Renders nothing. The work is a DOM side effect — see inert-siblings.ts for
 * why the app cannot simply be wrapped in one `inert` element: `inert` cascades
 * to the whole subtree, and the `sheet` host is deliberately nested inside the
 * app content so a bottom sheet rests on the mobile tab bar rather than under
 * it. Wrapping made the sheet's own content inert the moment it opened.
 *
 * Web only. Native has no `inert`: front-layer.tsx hides the page from a screen
 * reader there, and the backdrop of the layer takes the touches.
 */
function ModalInertGate({ domNodes }: { domNodes: HostState['domNodes'] }) {
    const isModalOpen = useIsModalLayerOpen()
    const rootNode = domNodes.root
    const sheetNode = domNodes.sheet

    // The overlay hosts, plus a tick that changes whenever the set of
    // always-interactive surfaces does — a toast raised by the dialog's own
    // save mounts AFTER the modal, so the gate has to re-run for it.
    const exemptEpoch = useSyncExternalStore(
        subscribeInertExemptions,
        inertExemptionEpoch,
        ZERO_EPOCH
    )

    useLayoutEffect(() => {
        if (Platform.OS !== 'web') return
        if (!isModalOpen) {
            clearInertSiblings()
            return
        }
        // Reading exemptEpoch here is what makes it a real dependency rather
        // than a bare cache-buster: the exemptions it counts are an input to
        // the call below.
        void exemptEpoch
        applyInertSiblings([rootNode, sheetNode])
        return clearInertSiblings
    }, [isModalOpen, rootNode, sheetNode, exemptEpoch])

    return null
}

function useActions(): HostActions {
    const actions = useContext(ActionsContext)
    if (!actions) throw new Error('Overlay surfaces need <OverlayProvider> above them')
    return actions
}

function useHostState(): HostState {
    const state = useContext(StateContext)
    if (!state) throw new Error('Overlay surfaces need <OverlayProvider> above them')
    return state
}

/**
 * A place layers can render into. Fills its parent and lets pointers through
 * where no layer is drawn, so a host mounted inside the mobile content region
 * costs that region nothing while no sheet is open.
 */
export function OverlayHost({ name }: { name: OverlayHostName }) {
    const { registerHost, unregisterHost } = useActions()
    const items = useContext(ItemsContext)
    const setRef = useCallback(
        (node: ViewInstance | null) => {
            if (node)
                registerHost(name, Platform.OS === 'web' ? (node as unknown as HTMLElement) : null)
        },
        [name, registerHost]
    )
    useLayoutEffect(() => () => unregisterHost(name), [name, unregisterHost])
    // A change of the user or the server replaces the tree with the `sheet` host in one commit, and the layers of the old
    // tree leave the list only after it. Drawn here, their content would mount again and read as the user who is gone.
    // A layer that stays publishes a new item, because `relayErrors` wraps its content again in each render. Weak, so
    // that nothing of that user stays in memory.
    const [itemsOfOldHost] = useState(() => new WeakSet(items[name]))
    const hostItems = (items[name] ?? []).filter(item => !itemsOfOldHost.has(item))

    return (
        <View
            ref={setRef}
            pointerEvents="box-none"
            style={[StyleSheet.absoluteFill, HOST_STYLE[name]]}
            // An empty host must stay in the tree so a layer can portal into
            // it on the very next commit.
            collapsable={false}
        >
            {hostItems.map(item => (
                // Siblings, in mount order: a later layer paints over an
                // earlier one, which is the stacking a nested dialog needs
                // with no z-index in sight.
                <HostItemBoundary key={item.id}>{item.node}</HostItemBoundary>
            ))}
        </View>
    )
}

function HostItemBoundary({ children }: { children: ReactNode }) {
    return <>{children}</>
}

// Above gluestack's own overlay layer (9999 — its drawers still live there,
// and a menu opened from inside one must paint over it), the sidebar drawer
// (201) and the mobile sheet chrome (250); below the host of the notices
// (10000), which must stay readable over any dialog. `fixed` so the two
// cover the viewport, not the scrolled document; it is a web-only
// position react-native's types do not know. The sheet host stays absolute:
// it must fill its region of the mobile chrome, not the screen.
const HOST_STYLE: Partial<Record<OverlayHostName, object>> =
    Platform.OS === 'web'
        ? {
              root: { zIndex: 9999, position: 'fixed' },
              notices: { zIndex: 10000, position: 'fixed' },
          }
        : {}

export interface OverlayPlace {
    id: string
    /** The host that was asked for. */
    wanted: OverlayHostName
    /** The host that renders the layer. */
    host: OverlayHostName
}

/**
 * The host of a layer. A surface that lays itself out for its host calls it and
 * gives the answer to `PlacedPortal`.
 *
 * Another host would mount the content again, and a typed text would go away
 * with it. So a turn of the device moves nothing: a sheet that is open in the
 * root host stays there when the `sheet` host comes, and the layout keeps the
 * `sheet` host while a sheet is in it (`useIsSheetHostInUse`).
 */
export function useOverlayPlace(wanted: OverlayHostName): OverlayPlace {
    const { hosts, keptInRoot } = useHostState()
    const id = useId()
    if (wanted !== 'sheet') return { id, wanted, host: wanted }
    const isInSheetHost = hosts.sheet === true && !keptInRoot.has(id)
    return { id, wanted, host: isInSheetHost ? 'sheet' : 'root' }
}

/**
 * Renders `children` inside a host.
 *
 * Web: a React portal, so `contains()` and the consumer's contexts both work
 * as they would in place. Native: the host renders the element for us, so a
 * consumer's own React contexts reach it only when registered with
 * `carryIntoOverlays` (carried-contexts.tsx); forms, stores and queries need
 * no registration.
 */
export function OverlayPortal({
    host = 'root',
    children,
}: {
    host?: OverlayHostName
    children: ReactNode
}) {
    return <PlacedPortal place={useOverlayPlace(host)}>{children}</PlacedPortal>
}

export function PlacedPortal({ place, children }: { place: OverlayPlace; children: ReactNode }) {
    const { mount, unmount, settle } = useActions()
    const { domNodes } = useHostState()
    const { id, wanted, host: resolvedHost } = place
    const carriedValues = useCarriedValues()
    const relayErrors = useErrorRelay()

    useEffect(() => {
        if (wanted === 'sheet') return settle(resolvedHost, id)
    }, [settle, wanted, resolvedHost, id])

    // Re-published on every render so the host shows the latest children.
    const user = useRef(0)
    useLayoutEffect(() => {
        if (Platform.OS === 'web') return
        user.current = contentUser()
        mount(resolvedHost, id, relayErrors(withCarriedValues(carriedValues, children)))
    })
    useLayoutEffect(() => {
        if (Platform.OS === 'web') return
        return () => unmount(resolvedHost, id, user.current)
    }, [unmount, resolvedHost, id])

    if (Platform.OS !== 'web') return null
    const node = domNodes[resolvedHost]
    if (!node) return null
    return createPortal(children, node)
}

/** Whether a sheet is in the `sheet` host. The layout must keep the host until this is false. */
export function useIsSheetHostInUse(): boolean {
    return useHostState().inSheet.size > 0
}

const ZERO_EPOCH = () => 0
