import type { SlotEntry } from 'ferrobase:packages'
import { useQueries } from '@tanstack/react-query'
import { useAreAppsKnown, useOpenPackages } from '@tinycld/core/client/internal/lib/closed-packages'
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
import { type ComponentType, useMemo } from 'react'

const CONTEXT = 'core.setup'

/** How long the setup waits for the files of one package. The others can then go on. */
export const STEP_LOAD_MS = 10_000

const MOST_RETRIES = 3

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
    // The address of a step has a `.` between the package and the id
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

interface StepSource {
    package: string
    /** One function for each step, and each gives the entry of its step. */
    entries: readonly (() => Promise<SetupStepEntry>)[]
}

/** Core and each package with a step. The list is fixed in the build. */
function stepSources(): readonly StepSource[] {
    const given = packageSteps()
    const names = new Set(given.map(entry => entry.package))
    const ofPackages = [...names].map(name => ({
        package: name,
        entries: given.filter(entry => entry.package === name).map(entry => () => entryOf(entry)),
    }))
    const ofCore = setupStepEntries.map(entry => async () => entry)
    return [{ package: 'core', entries: ofCore }, ...ofPackages].filter(
        ({ entries }) => entries.length > 0
    )
}

/** The good steps of one package. A wrong one is left out, so that a broken package cannot stop the setup. */
async function loadSource(source: StepSource): Promise<LoadedSetupStep[]> {
    const report = (error: unknown) => log.error(CONTEXT, error, { package: source.package })
    const loaded = await Promise.all(
        source.entries.map(async entry => {
            try {
                return await loadStep(await entry())
            } catch (error) {
                // The query tries again, and also when the network comes back
                if (isChunkLoadError(error)) throw error
                report(error)
                return null
            }
        })
    )
    const steps = new Map<string, LoadedSetupStep>()
    for (const step of loaded) {
        if (step === null) continue
        if (steps.has(step.id)) report(new Error(`Two setup steps have the id ${step.id}`))
        else steps.set(step.id, step)
    }
    return [...steps.values()]
}

const queryOf = (source: StepSource) => ({
    queryKey: [CONTEXT, source.package],
    queryFn: () =>
        withTimeLimit(
            {
                ms: STEP_LOAD_MS,
                // Not the signal of the query: a load of a file cannot stop
                signal: new AbortController().signal,
                errorAtLimit: () =>
                    new Error(`The setup steps of ${source.package} did not load in time`),
            },
            () => loadSource(source)
        ),
    // After the time limit, the user waited long enough
    retry: (count: number, error: Error) => count < MOST_RETRIES && isChunkLoadError(error),
    // Files of the build. They do not change, and one wrong step gives one line in the log
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
    networkMode: 'always' as const,
    refetchOnReconnect: true,
})

interface SourceResult {
    data: LoadedSetupStep[] | undefined
    isFetched: boolean
    isError: boolean
}

const combine = (results: SourceResult[]) => ({
    steps: results.flatMap(({ data }) => data ?? []).sort(compareStepOrder),
    // Not `isPending`: it is true again in a later try, and the open step would go away with what the user typed
    areLoaded: results.every(({ isFetched }) => isFetched),
    isError: results.some(({ isError }) => isError),
})

const nameOf = (step: LoadedSetupStep) => step.package

/** Loads the files again that did not come. */
const retry = (): Promise<void> =>
    publicQueryClient.refetchQueries({
        queryKey: [CONTEXT],
        predicate: ({ state }) => state.status === 'error',
    })

/**
 * The steps of core and of the open packages, in their order. The place of a step depends only on its key and its id, so
 * a step that comes late, or whose package opens later, does not change the order of the others. Find the open step by
 * its id and not by its place.
 *
 * Until `isReady`, a step can be missing: do not choose the next step before that. With `isError`, the files of a package
 * did not come, and the others are there.
 */
export function useSetupSteps() {
    const queries = useMemo(() => stepSources().map(queryOf), [])
    // The steps are the same for each user
    const { steps, areLoaded, isError } = useQueries({ queries, combine }, publicQueryClient)
    const open = useOpenPackages(steps, nameOf)
    const areAppsKnown = useAreAppsKnown()
    return { steps: open, isReady: areLoaded && areAppsKnown, isError, retry }
}
