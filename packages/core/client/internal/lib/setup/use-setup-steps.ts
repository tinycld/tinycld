import type { SlotEntry } from 'ferrobase:packages'
import { useQueries } from '@tanstack/react-query'
import { useAreAppsKnown, useOpenPackages } from '@tinycld/core/client/internal/lib/closed-packages'
import { useAccessFacts } from '@tinycld/core/client/internal/lib/pkg-access'
import { publicQueryClient } from '@tinycld/core/client/internal/lib/public-query-client'
import { compareStepOrder, isValidOrderKey } from '@tinycld/core/client/internal/lib/setup/order'
import {
    packageSteps,
    type SetupStepEntry,
    setupStepEntries,
} from '@tinycld/core/client/internal/lib/setup/registry'
import { withTimeLimit } from '@tinycld/core/client/internal/lib/time-limit'
import { log } from '@tinycld/core/client/lib/logger'
import type {
    SetupStep,
    SetupStepModule,
    SetupStepProps,
} from '@tinycld/core/client/lib/setup/types'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'
import { isChunkLoadError } from 'one'
import { type ComponentType, useEffect, useMemo, useState } from 'react'

const CONTEXT = 'core.setup'

/** How long the setup waits for the files of one step, with all tries. The others can then go on. */
export const STEP_LOAD_MS = 10_000

const RETRY_PAUSES_MS = [1_000, 2_000, 4_000]

export interface LoadedSetupStep {
    /** `<package>:<id>` */
    id: string
    package: string
    label: string
    order: string | null
    Component: ComponentType<SetupStepProps>
    /** Null when the step reads no data. */
    useIsStepDone: () => boolean | undefined | null
    useIsStepVisible: () => boolean | undefined
}

const useNoDerivedState = () => null
const useAlwaysVisible = () => true

// `memo` and `forwardRef` give an object
const isComponent = (value: unknown) =>
    typeof value === 'function' ||
    (typeof value === 'object' && value !== null && '$$typeof' in value)

const isOptionalHook = (value: unknown) => value === undefined || typeof value === 'function'

export function isSetupStepModule(module: unknown): module is SetupStepModule {
    if (typeof module !== 'object' || module === null) return false
    const { default: Step, useIsStepDone, useIsStepVisible } = module as Record<string, unknown>
    return isComponent(Step) && isOptionalHook(useIsStepDone) && isOptionalHook(useIsStepVisible)
}

// The type check of a package can be skipped, so the value can have any form
const stepSchema = z.object({
    // The address of a step has a `~` between the package and the id
    id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
    label: z.string().trim().min(1),
    order: z.string().refine(isValidOrderKey).optional(),
    load: z.custom<SetupStep['load']>(value => typeof value === 'function'),
})

async function entryOf(given: SlotEntry<SetupStep>): Promise<SetupStepEntry> {
    const { id, label, order, load } = stepSchema.parse((await given.load()).default)
    return {
        id: `${given.package}:${id}`,
        package: given.package,
        label,
        order: order ?? null,
        load,
    }
}

async function loadStep(entry: SetupStepEntry): Promise<LoadedSetupStep> {
    const module = await entry.load()
    if (!isSetupStepModule(module)) {
        throw new Error(`The module of the setup step ${entry.id} is not correct`)
    }
    return {
        id: entry.id,
        package: entry.package,
        label: entry.label,
        order: entry.order,
        Component: module.default,
        useIsStepDone: module.useIsStepDone ?? useNoDerivedState,
        useIsStepVisible: module.useIsStepVisible ?? useAlwaysVisible,
    }
}

/** One step before its load: only its package is known. */
interface StepSource {
    package: string
    /** Its place in the list of the build. */
    index: number
    entry: () => Promise<SetupStepEntry>
}

/** Core and each package with a step. The list is fixed in the build. */
function stepSources(): readonly StepSource[] {
    const ofCore = setupStepEntries.map(entry => ({ package: 'core', entry: async () => entry }))
    const ofPackages = packageSteps().map(given => ({
        package: given.package,
        entry: () => entryOf(given),
    }))
    return [...ofCore, ...ofPackages].map((source, index) => ({ ...source, index }))
}

/** What a load gave. With no step and `isLost` false, the step is wrong: another try gives the same. */
interface LoadResult {
    step: LoadedSetupStep | null
    /** Its file did not come. */
    isLost: boolean
}

class LoadLimitError extends Error {}

/** Loads a step, and tries again after a lost file until `cut`. */
async function loadWithRetries(source: StepSource, cut: AbortSignal): Promise<LoadedSetupStep> {
    for (const pause of RETRY_PAUSES_MS) {
        try {
            return await loadStep(await source.entry())
        } catch (error) {
            if (!isChunkLoadError(error)) throw error
        }
        await new Promise(resolve => setTimeout(resolve, pause))
        cut.throwIfAborted()
    }
    return loadStep(await source.entry())
}

/** Never rejects: a broken package cannot stop the setup. `last` is the result of the load before this one. */
async function loadSource(source: StepSource, last: LoadResult | undefined): Promise<LoadResult> {
    const limit = {
        ms: STEP_LOAD_MS,
        // Not the signal of the query: a load of a file cannot stop
        signal: new AbortController().signal,
        errorAtLimit: () => new LoadLimitError('The file of a setup step did not come in time'),
    }
    try {
        const step = await withTimeLimit(limit, cut => loadWithRetries(source, cut))
        return { step, isLost: false }
    } catch (error) {
        const isLost = error instanceof LoadLimitError || isChunkLoadError(error)
        const extra = { package: source.package }
        if (!isLost) log.error(CONTEXT, error, extra)
        // The network is away, or the server has a new version: no defect. A later try that fails too is the same problem
        else if (!last?.isLost) log.warn(CONTEXT, String(error), extra)
        return { step: null, isLost }
    }
}

function queryOf(source: StepSource) {
    const queryKey = [CONTEXT, source.package, source.index]
    return {
        queryKey,
        queryFn: () => loadSource(source, publicQueryClient.getQueryData<LoadResult>(queryKey)),
        // The files of a build do not change. One that did not come loads again on a mount and when the network comes back
        staleTime: ({ state }: { state: { data: LoadResult | undefined } }) =>
            state.data?.isLost ? 0 : Number.POSITIVE_INFINITY,
        gcTime: Number.POSITIVE_INFINITY,
        networkMode: 'always' as const,
        refetchOnReconnect: true,
    }
}

interface SourceResult {
    data: LoadResult | undefined
    isFetched: boolean
}

const combine = (results: SourceResult[]) => ({
    // A set, because React Query copies the parts of a list that changed, and a copy of a `memo` is another component:
    // React would then build the open step again, without what the user typed
    loaded: new Set(results.flatMap(({ data }) => data?.step ?? [])),
    // Not `isPending` or `isFetching`: a later try must not take the open step away
    areLoaded: results.every(({ isFetched }) => isFetched),
    isError: results.some(({ data }) => data?.isLost),
})

/** The first step of each id, in their order, and the others in `doubles`. */
function sortSteps(loaded: ReadonlySet<LoadedSetupStep>) {
    const steps = new Map<string, LoadedSetupStep>()
    const doubles: LoadedSetupStep[] = []
    for (const step of loaded) {
        if (steps.has(step.id)) doubles.push(step)
        else steps.set(step.id, step)
    }
    return { steps: [...steps.values()].sort(compareStepOrder), doubles }
}

// Each mount finds the same double again
const reported = new WeakSet<LoadedSetupStep>()

function reportDouble(step: LoadedSetupStep): void {
    if (reported.has(step)) return
    reported.add(step)
    log.error(CONTEXT, new Error(`Two setup steps have the id ${step.id}`), {
        package: step.package,
    })
}

/** True from the first time that `isReady` is true. */
function useStaysReady(isReady: boolean): boolean {
    const [wasReady, setWasReady] = useState(isReady)
    if (isReady && !wasReady) setWasReady(true)
    return isReady || wasReady
}

const nameOf = (source: StepSource) => source.package

/** Loads the files again that did not come. */
const retry = (): Promise<void> =>
    publicQueryClient.refetchQueries(
        {
            queryKey: [CONTEXT],
            // Not the files of a package that closed
            type: 'active',
            predicate: ({ state }) => (state.data as LoadResult | undefined)?.isLost === true,
        },
        // A second press waits for the load of the first one
        { cancelRefetch: false }
    )

/**
 * The steps of core and of the open packages, in their order. The place of a step depends only on its key and its id, so
 * a step that comes late, or whose package opens later, does not change the order of the others. Find the open step by
 * its id and not by its place.
 *
 * Until `isReady`, a step can be missing: do not choose the next step before that. It then stays true, also while the
 * files of a package that opened later load. With `isError`, the file of a step did not come, and the others are there.
 */
export function useSetupSteps() {
    const sources = useMemo(stepSources, [])
    const open = useOpenPackages(sources, nameOf)
    const queries = useMemo(() => open.map(queryOf), [open])
    // The steps are the same for each user
    const { loaded, areLoaded, isError } = useQueries({ queries, combine }, publicQueryClient)
    const { steps, doubles } = useMemo(() => sortSteps(loaded), [loaded])
    useEffect(() => {
        doubles.forEach(reportDouble)
    }, [doubles])
    const areAppsKnown = useAreAppsKnown()
    // Not only `areAppsKnown`: that one has a limit of time, and then the steps of each package miss
    const { state: accessState } = useAccessFacts()
    const isReady = useStaysReady(areLoaded && areAppsKnown && accessState === 'ready')
    return { steps, isReady, isError, retry }
}
