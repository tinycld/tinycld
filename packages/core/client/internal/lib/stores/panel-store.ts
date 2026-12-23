import { asyncStorage, create, persist } from '@tinycld/core/client/lib/store'

interface PanelState {
    /** The docked sidebar of a wide window. It is of the device, not of the user. */
    isSidebarOpen: boolean
    /** The page on the screen has a sidebar, so the rail shows the button for it. `PackageSidebar` writes it. */
    hasSidebar: boolean
    toggleSidebar: () => void
}

export const usePanelStore = create<PanelState>()(
    persist(
        set => ({
            isSidebarOpen: true,
            hasSidebar: false,
            toggleSidebar: () => set(s => ({ isSidebarOpen: !s.isSidebarOpen })),
        }),
        {
            name: 'tinycld_panels',
            storage: asyncStorage,
            partialize: s => ({ isSidebarOpen: s.isSidebarOpen }),
        }
    )
)
