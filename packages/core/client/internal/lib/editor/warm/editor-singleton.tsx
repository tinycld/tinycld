import { focusInput } from '@tinycld/core/client/internal/lib/editor/native-host/focus-input'
import { showErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { currentDb, subscribeDb } from '@tinycld/core/client/lib/data'
import { log } from '@tinycld/core/client/lib/logger'
import { carryIntoOverlays } from '@tinycld/core/client/ui/overlay/carried-contexts'
import {
    type ComponentProps,
    type ComponentType,
    createContext,
    type ReactNode,
    useCallback,
    useContext,
    useMemo,
    useRef,
    useState,
    useSyncExternalStore,
} from 'react'
import { Platform } from 'react-native'
import type { BootedEditorProps } from './BootedEditor'
import { type BuiltEditorStore, createBuiltEditorStore } from './built-editor'
import { createDraftStore, type DraftStore } from './draft-store'
import { createSurfaceOptions, type SurfaceOptions } from './surface-options'
import { createWarmEditorStore, type WarmEditorStore } from './warm-editor-store'

/** It changes only with the user. What changes with each key press is in `built`. */
export interface EditorSingletonValue {
    store: WarmEditorStore
    drafts: DraftStore
    options: SurfaceOptions
    /** Has no editor until the first section needs it and it is loaded. */
    built: BuiltEditorStore
    /** Loads the editor. Each later call does nothing, but it tries again after a failure. */
    declareNeed: () => void
}

const EditorSingletonContext = createContext<EditorSingletonValue | null>(null)
// A native dialog is drawn at the root of the app, above the provider
carryIntoOverlays(EditorSingletonContext)

export function useEditorSingleton(): EditorSingletonValue | null {
    return useContext(EditorSingletonContext)
}

/** Null only with no provider above. */
export function useDraftStore(): DraftStore | null {
    return useContext(EditorSingletonContext)?.drafts ?? null
}

type Booted = ComponentType<BootedEditorProps>

/** The editor library is large, and most pages have no editor. So the first page does not load it. */
const loadBootedEditor = async (): Promise<Booted> => (await import('./BootedEditor')).BootedEditor

function noteLoadFailure() {
    const canReload = Platform.OS === 'web'
    showErrorNotice({
        title: 'The editor did not load',
        // After an update of the app, the server does not have the files of this page any more
        body: canReload
            ? 'Try again. If it does not load, the app can have a new version: reload the page to get it.'
            : 'Try again.',
        operation: 'core.editor.warm.load',
        action: canReload ? { label: 'Reload', onPress: () => location.reload() } : undefined,
    })
}

const userKeyOf = () => currentDb()?.key ?? null

/** What belongs to one user. The next one gets new parts, and so an editor with nothing of the user before. */
const createSession = (userKey: string | null) => ({
    userKey,
    store: createWarmEditorStore(),
    drafts: createDraftStore(),
    options: createSurfaceOptions(),
    built: createBuiltEditorStore(),
})

/**
 * One editor for the whole app: a new one is slow to start, above all on native. It loads when the first section calls
 * `useEditorNeeded`, or when a surface takes it, and it stays then. The root of the app has the provider.
 */
export function EditorSingletonProvider({ children }: { children?: ReactNode }) {
    const userKey = useSyncExternalStore(subscribeDb, userKeyOf, userKeyOf)
    const [session, setSession] = useState(() => createSession(userKey))
    if (session.userKey !== userKey) setSession(createSession(userKey))

    const [Booted, setBooted] = useState<Booted | null>(null)
    const { isLoading, start } = useBoot(setBooted)
    const { store, drafts, options, built } = session
    const declareNeed = useCallback(() => {
        if (isLoading.current) return
        // The surface that waits then can be another one than the caller
        void start(() => store.holder() !== null)
    }, [isLoading, start, store])
    const value = useMemo<EditorSingletonValue>(
        () => ({ store, drafts, options, built, declareNeed }),
        [store, drafts, options, built, declareNeed]
    )

    // `children` keeps its place when the editor loads: another tree above it would mount each screen again
    return (
        <EditorSingletonContext.Provider value={value}>
            {children}
            <LoadedEditor
                Booted={Booted}
                userKey={userKey}
                store={store}
                options={options}
                built={built}
            />
        </EditorSingletonContext.Provider>
    )
}

type LoadedEditorProps = ComponentProps<Booted> & { Booted: Booted | null; userKey: string | null }

/** The editor after its load. A new user gets a new one. */
function LoadedEditor({ Booted, userKey, ...props }: LoadedEditorProps) {
    if (!Booted) return null
    return <Booted key={userKey} {...props} />
}

/** One load at a time, with one message when it fails. */
function useBoot(onLoad: (update: () => Booted) => void) {
    /** Also true when the editor is there. */
    const isLoading = useRef(false)
    const start = useCallback(
        async (isAwaited: () => boolean) => {
            isLoading.current = true
            try {
                // The load keeps a phone busy for a second, and the user can type from the press on
                await focusInput.afterPress()
                const loaded = await loadBootedEditor()
                onLoad(() => loaded)
            } catch (error) {
                isLoading.current = false
                log.error('core.editor.warm.load', error)
                // No page comes that could take the keys
                focusInput.endPresses()
                // Nobody waits for the editor when a section only prepares it
                if (isAwaited()) noteLoadFailure()
            }
        },
        [onLoad]
    )
    return { isLoading, start }
}
