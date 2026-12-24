/**
 * Holding the app out of play while a modal layer is open.
 *
 * A dialog sets `aria-modal` on its own surface, but that is a hint to a screen
 * reader and nothing more: the rest of the document stays focusable,
 * hit-testable and queryable behind a backdrop that only covers it visually. A
 * press aimed at something behind the dialog does not reach it — it dismisses
 * the dialog — while anything that targets an element by its content (a screen
 * reader, keyboard navigation, an e2e locator) still finds the page behind and
 * acts on it. `inert` is what actually holds it out.
 *
 * The obvious shape — one `inert` wrapper around the app, with the hosts as its
 * siblings — does not work here. `inert` cascades to the entire subtree and a
 * descendant cannot undo it, and the `sheet` host is deliberately nested deep
 * inside the app content: a Sheet rests at the bottom edge of its PARENT, which
 * is what puts it exactly on the mobile tab bar rather than under it. Wrapping
 * the app therefore made every bottom sheet inert as soon as it opened — the
 * sheet's own content included.
 *
 * So inert the rest of the document instead, the way a native `<dialog>` does:
 * from each live host node, walk up to the document body marking every SIBLING
 * along the path. Everything outside those paths goes inert; every host stays
 * interactive no matter how deeply it is nested, and nothing about a host's
 * position in the layout changes.
 */

const MARKED = new Set<HTMLElement>()

/**
 * Extra nodes that must stay interactive, beyond the overlay hosts.
 *
 * The notices (the messages, the notice of the connection) are in a host of
 * their own that holds no modal surface, so the host paths of the modal
 * layers do not protect them. A toast raised by a dialog's save is
 * the case that matters: inerting it leaves its Dismiss and Undo dead and
 * hides it from a screen reader, at exactly the moment it has something to
 * say. A press on one of them is also no press outside a layer
 * (`isInertExempt`, read by layer-stack.ts).
 *
 * A registered node must be a LEAF surface — the toast strip, the offline
 * overlay — never an ancestor of app content. A protected node's own subtree
 * is left alone on purpose (its contents are the thing being kept usable), so
 * exempting an ancestor of the app would leave that entire branch interactive
 * behind the modal: every control the dialog exists to hold out of play stays
 * clickable and stays visible to a screen reader, with nothing to show that
 * the guard was skipped. `protectedLeaves` below refuses that rather than
 * trusting the caller: a registered node that CONTAINS another node we must
 * keep is walked like any other ancestor.
 */
const EXEMPT = new Set<HTMLElement>()
const exemptListeners = new Set<() => void>()
let exemptEpoch = 0

/** Changes whenever the exempt set does, so a subscriber can re-read it. */
export function inertExemptionEpoch(): number {
    return exemptEpoch
}

/**
 * Registers a node as always-interactive. Returns its unregister.
 *
 * The node must be a leaf surface, not an ancestor of app content — see the
 * EXEMPT doc above. Passing an ancestor is not silently honoured: the walk
 * still descends through it.
 */
export function exemptFromInert(node: HTMLElement | null | undefined): () => void {
    if (!node) return () => {}
    EXEMPT.add(node)
    exemptEpoch += 1
    for (const listener of exemptListeners) listener()
    return () => {
        EXEMPT.delete(node)
        exemptEpoch += 1
        for (const listener of exemptListeners) listener()
    }
}

/** Whether `target` is in one of the registered nodes. */
export function isInertExempt(target: Node | null): boolean {
    return [...EXEMPT].some(node => node.contains(target))
}

/** Notified when the exempt set changes, so the gate can re-apply. */
export function subscribeInertExemptions(listener: () => void): () => void {
    exemptListeners.add(listener)
    return () => {
        exemptListeners.delete(listener)
    }
}

function isElement(node: Node | null): node is HTMLElement {
    return node != null && node.nodeType === 1
}

/**
 * The elements that must stay interactive: every ancestor of every host, up to
 * and including the body. A sibling of one of these is outside every host.
 */
function pathsToRoot(hosts: readonly HTMLElement[], body: HTMLElement): Set<HTMLElement> {
    const keep = new Set<HTMLElement>()
    for (const host of hosts) {
        let node: HTMLElement | null = host
        while (node && node !== body.parentElement) {
            keep.add(node)
            node = node.parentElement
        }
    }
    keep.add(body)
    return keep
}

/** Drops `inert` from everything this module set it on. */
export function clearInertSiblings() {
    for (const el of MARKED) el.removeAttribute('inert')
    MARKED.clear()
}

/**
 * The protected nodes whose own subtree must not be walked.
 *
 * A protected node's contents are the thing being kept interactive, so it has
 * no siblings of its own to mark and descending into it would inert the
 * surface we are protecting. But that only holds for a LEAF: a protected node
 * that contains ANOTHER protected node is an ancestor, and skipping it would
 * leave everything else under it interactive too — see the EXEMPT doc. So a
 * node is treated as a leaf only when nothing else protected sits inside it.
 */
function protectedLeaves(live: readonly HTMLElement[]): Set<HTMLElement> {
    const leaves = new Set<HTMLElement>()
    for (const node of live) {
        const containsAnother = live.some(other => other !== node && node.contains(other))
        if (!containsAnother) leaves.add(node)
    }
    return leaves
}

/**
 * Marks everything outside the hosts' ancestor paths `inert`, and clears any
 * marks from a previous call. Safe to run on every change: it recomputes from
 * scratch rather than trying to diff, because the tree moves under it (a host
 * mounts, a screen re-renders) and a stale diff would strand an `inert`.
 *
 * `hosts` are the overlay hosts' DOM nodes. An empty list clears everything —
 * with no host there is no modal surface to protect, and inerting the whole
 * document would lock the user out.
 */
export function applyInertSiblings(hosts: readonly (HTMLElement | undefined)[]) {
    // A body, not `typeof document`: native has a `document` stub with no body.
    // (This leaf imports nothing, so it cannot read Platform.OS; its caller does.)
    const body: HTMLElement | undefined = globalThis.document?.body
    if (!body) return
    clearInertSiblings()
    const live = [...hosts, ...EXEMPT].filter((h): h is HTMLElement => h?.isConnected === true)
    if (live.length === 0) return

    const keep = pathsToRoot(live, body)
    const leaves = protectedLeaves(live)

    for (const node of keep) {
        if (leaves.has(node)) continue
        for (const child of Array.from(node.children)) {
            if (!isElement(child) || keep.has(child)) continue
            // Never re-mark something already inert for its own reasons — this
            // module must not clear an attribute it did not set.
            if (child.hasAttribute('inert')) continue
            child.setAttribute('inert', '')
            MARKED.add(child)
        }
    }
}
