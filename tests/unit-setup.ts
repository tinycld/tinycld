import { locks } from 'node:worker_threads'
import { vi } from 'vitest'

// The build sets it, and the UI libraries read it when they load. As in a development build, the log writes each line to
// the console, where a test reads it. Not a stub, because `vi.unstubAllGlobals` of a test would remove it.
Object.assign(globalThis, { __DEV__: true })

// happy-dom gives `null` for `navigator.locks`, which no browser does: a browser has a lock manager, or nothing (a page
// that is not secure, such as plain http on another host). The auth client takes `null` for a lock manager and fails at a
// sign-in. So a test document has the lock manager of Node, as a page on https has one
if (typeof document !== 'undefined') {
    Object.defineProperty(Object.getPrototypeOf(navigator), 'locks', {
        value: locks,
        configurable: true,
    })
}

// A document of a test has no size, and the app would show the parts for a phone
if (typeof document !== 'undefined') {
    Object.defineProperties(document.documentElement, {
        clientWidth: { value: 1024, configurable: true },
        clientHeight: { value: 768, configurable: true },
    })
}

// It starts the app when it loads. A test that needs more of it, or another answer, mocks it again in its own file.
vi.mock('one', () => ({
    Head: ({ children }: { children: unknown }) => children,
    Link: { resolveHref: (href: unknown) => String(href) },
    Navigator: { useContext: () => ({ state: undefined }) },
    One: { Storage: globalThis.localStorage },
    // The text of Chrome, which is enough here
    isChunkLoadError: (error: unknown) =>
        String(error).includes('Failed to fetch dynamically imported module'),
    router: { push: () => {}, replace: () => {} },
    // No promise: no page has a file to wait for
    routerStore: {
        normalizeLoaderPath: (address: string) => address,
        preloadedLoaderData: {},
        preloadingLoader: {},
        preloadRoute: () => {},
    },
    useActiveParams: () => ({}),
    // For `useLeaveGuard`: a unit test has no page that the user can leave
    useBlocker: () => ({ state: 'unblocked' }),
    // It never runs the callback. A test can take that from the calls, and give the focus itself.
    useFocusEffect: vi.fn(),
    useNavigationContainerRef: () => ({ addListener: () => () => {}, isReady: () => false }),
    usePathname: () => '/',
    useSafeAreaInsets: vi.fn(() => ({ top: 0, right: 0, bottom: 0, left: 0 })),
    useUnstableGlobalHref: () => '/',
}))

// Its files import others with no extension, which Node cannot read. A unit test has no page around its parts.
vi.mock('@react-navigation/native', async () => {
    const { createContext } = await import('react')
    return {
        IsFocusedContext: createContext<boolean | undefined>(undefined),
        NavigationContext: createContext<unknown>(undefined),
        useNavigation: () => ({ isFocused: () => true, dispatch: () => {} }),
        usePreventRemove: () => {},
    }
})

// It reads the style sheet of the build when it loads, and a unit test has no build and no style sheet
vi.mock('uniwind', () => ({
    useCSSVariable: () => '',
    withUniwind: (component: unknown) => component,
    Uniwind: { setTheme: () => {}, updateCSSVariables: () => {} },
}))
