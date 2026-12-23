import { showErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { currentDb, subscribeDb } from '@tinycld/core/client/lib/data'
import type { EditorResult } from '@tinycld/core/client/lib/editor/types'
import {
    createWarmEditorStore,
    type WarmEditorStore,
} from '@tinycld/core/client/lib/editor/warm/warm-editor-store'
import { log } from '@tinycld/core/client/lib/logger'
import { carryIntoOverlays } from '@tinycld/core/client/ui/overlay/carried-contexts'
import {
    type ComponentType,
    createContext,
    memo,
    type ReactNode,
    useCallback,
    useContext,
    useMemo,
    useState,
    useSyncExternalStore,
} from 'react'
import type { BootedEditorProps, BuiltEditor } from './BootedEditor'
import { createDraftStore, type DraftStore } from './draft-store'
import { createSurfaceOptions, type SurfaceOptions } from './surface-options'

export interface EditorSingletonValue {
    store: WarmEditorStore
    drafts: DraftStore
    options: SurfaceOptions
    /** The editor, or null until the first section needs it and it is loaded. */
    result: EditorResult | null
    /** The generation of `store` that `result` is built for, or null while it is built again. */
    resultGeneration: number | null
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

let pending: Promise<Booted> | null = null

/** The editor library is large, and most pages have no editor. So the first page does not load it. */
function loadBootedEditor(): Promise<Booted> {
    pending ??= import('./BootedEditor')
        .then(({ BootedEditor }) => BootedEditor)
        .catch(error => {
            // So that the next press tries again
            pending = null
            throw error
        })
    return pending
}

const userKeyOf = () => currentDb()?.key ?? null

/** What belongs to one user. The next one gets new parts, and so an editor with nothing of the user before. */
const createSession = (userKey: string | null) => ({
    userKey,
    store: createWarmEditorStore(),
    drafts: createDraftStore(),
    options: createSurfaceOptions(),
})

/**
 * One editor for the whole app: a new one is slow to start, above all on native. It loads when the first section calls
 * `useEditorNeeded`, or when a surface takes it, and it stays then. The root of the app has the provider.
 */
export function EditorSingletonProvider({ children }: { children?: ReactNode }) {
    const userKey = useSyncExternalStore(subscribeDb, userKeyOf, userKeyOf)
    const [session, setSession] = useState(() => createSession(userKey))
    if (session.userKey !== userKey) setSession(createSession(userKey))
    const { store, drafts, options } = session

    const [Booted, setBooted] = useState<Booted | null>(null)
    const declareNeed = useCallback(() => {
        loadBootedEditor().then(
            loaded => setBooted(() => loaded),
            error => {
                log.error('core.editor.warm.load', error)
                // Nobody waits for the editor when a section only prepares it
                if (store.holder() === null) return
                showErrorNotice({
                    title: 'The editor did not load',
                    body: 'Check your connection, and then try again.',
                    operation: 'core.editor.warm.load',
                })
            }
        )
    }, [store])

    const [built, setBuilt] = useState<BuiltEditor | null>(null)
    const value = useMemo<EditorSingletonValue>(() => {
        const own = built?.store === store ? built : null
        return {
            store,
            drafts,
            options,
            result: own?.result ?? null,
            resultGeneration: own?.generation ?? null,
            declareNeed,
        }
    }, [store, drafts, options, built, declareNeed])

    // `children` keeps its place when the editor loads: another tree above it would mount each screen again
    return (
        <EditorSingletonContext.Provider value={value}>
            {children}
            <BootedGate
                key={userKey}
                Booted={Booted}
                store={store}
                options={options}
                onChange={setBuilt}
            />
        </EditorSingletonContext.Provider>
    )
}

// The editor gives its state to the provider, and the provider renders again. Without `memo` that would render the
// editor again, which gives a new state, without an end.
const BootedGate = memo(function BootedGate({
    Booted,
    ...props
}: BootedEditorProps & { Booted: Booted | null }) {
    return Booted && <Booted {...props} />
})
