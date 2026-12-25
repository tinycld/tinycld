import { asyncStorage, create, persist } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'

/**
 * How long the edge swipe of the drawer stays off after a drag of a package ends. On a phone, a finger at the left edge
 * of the glass can leave it for a moment when it turns back. iOS then ends the touch and starts a new one at the edge,
 * which looks like a swipe that opens the drawer.
 */
const EDGE_SWIPE_RESUME_GRACE_MS = 400

let edgeSwipeResumeTimer: ReturnType<typeof setTimeout> | null = null

interface WorkspaceState {
    /** The sidebar of the package on a phone. */
    isDrawerOpen: boolean
    /** The More drawer of a phone. */
    isMoreOpen: boolean
    /** The list of the bell. */
    isNotificationsOpen: boolean
    isEdgeSwipeSuspended: boolean
    /** The page that the user left in each package, by the name of the package. Saved on the device. */
    lastPackageHref: Record<string, string>
    setDrawerOpen: (open: boolean) => void
    /**
     * For a package with a drag of its own: call it with `true` at the start and `false` at the end, so that the drawer
     * does not take a touch near the left edge.
     */
    setEdgeSwipeSuspended: (suspended: boolean) => void
    setMoreOpen: (open: boolean) => void
    setNotificationsOpen: (open: boolean) => void
    setLastPackageHref: (name: string, href: string) => void
    clearLastPackageHref: (name: string) => void
}

/** The state of the frame that belongs to one user. The width and the state of a panel are in `panel-store.ts`. */
export const useWorkspaceStore = create<WorkspaceState>()(
    persist(
        set => ({
            isDrawerOpen: false,
            isMoreOpen: false,
            isNotificationsOpen: false,
            isEdgeSwipeSuspended: false,
            lastPackageHref: {},

            setDrawerOpen: open => set({ isDrawerOpen: open }),
            setEdgeSwipeSuspended: suspended => {
                if (edgeSwipeResumeTimer) {
                    clearTimeout(edgeSwipeResumeTimer)
                    edgeSwipeResumeTimer = null
                }
                if (suspended) {
                    set({ isEdgeSwipeSuspended: true })
                    return
                }
                edgeSwipeResumeTimer = setTimeout(() => {
                    edgeSwipeResumeTimer = null
                    set({ isEdgeSwipeSuspended: false })
                }, EDGE_SWIPE_RESUME_GRACE_MS)
            },
            setMoreOpen: open => set({ isMoreOpen: open }),
            setNotificationsOpen: open => set({ isNotificationsOpen: open }),
            setLastPackageHref: (name, href) =>
                set(s => ({ lastPackageHref: { ...s.lastPackageHref, [name]: href } })),
            clearLastPackageHref: name =>
                set(s => {
                    if (!(name in s.lastPackageHref)) return s
                    const { [name]: _dropped, ...rest } = s.lastPackageHref
                    return { lastPackageHref: rest }
                }),
        }),
        {
            name: 'tinycld_workspace',
            storage: asyncStorage,
            partialize: s => ({ lastPackageHref: s.lastPackageHref }),
        }
    )
)

// The next user must not land on a page of the user before
resetOnUserChange(useWorkspaceStore)
