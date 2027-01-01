import { type SlotEntry, slot } from 'ferrobase:packages'
import { CORE_STEP_IDS } from '@tinycld/core/client/internal/lib/setup/step-ids'
import type { SetupStep } from '@tinycld/core/client/lib/setup/types'

export interface SetupStepEntry {
    /** `<package>:<id>` */
    id: string
    package: string
    label: string
    /** A key of `order.ts`. Null comes last. */
    order: string | null
    /** Gives a module that should be a `SetupStepModule`. The load checks it. */
    load: () => Promise<unknown>
}

/**
 * The steps of core whose screen is there, with the ids of `CORE_STEP_IDS`. Their keys are `a0` for `workspace`, `a1` for
 * `apps`, `a2` for `email` and `a3` for `team`: a package puts its step between them, so a key never changes.
 */
export const setupStepEntries: readonly SetupStepEntry[] = [
    {
        id: CORE_STEP_IDS.workspace,
        package: 'core',
        label: 'Organization',
        order: 'a0',
        load: () => import('@tinycld/core/client/internal/components/setup/steps/WorkspaceStep'),
    },
    {
        id: CORE_STEP_IDS.apps,
        package: 'core',
        label: 'Apps',
        order: 'a1',
        load: () => import('@tinycld/core/client/internal/components/setup/steps/AppsStep'),
    },
    {
        id: CORE_STEP_IDS.email,
        package: 'core',
        label: 'Email',
        order: 'a2',
        load: () => import('@tinycld/core/client/internal/components/setup/steps/EmailStep'),
    },
    {
        id: CORE_STEP_IDS.team,
        package: 'core',
        label: 'Team',
        order: 'a3',
        load: () => import('@tinycld/core/client/internal/components/setup/steps/TeamStep'),
    },
]

/** The entries of the packages, also of the closed ones. The id and the place of a step are known only after its load. */
export const packageSteps = (): readonly SlotEntry<SetupStep>[] => slot('core.setupSteps')

// A `:` in a path can look like the end of a scheme. And One takes a short text after a `.` for the end of a file name, as in
// `core.apps`: it then loads a new document. No name of a package and no id of a step has a `~`.
export function stepIdToParam(id: string): string {
    return id.replace(':', '~')
}

export function paramToStepId(param: string): string {
    return param.replace('~', ':')
}
