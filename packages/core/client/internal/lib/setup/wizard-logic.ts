import type { WizardSummary } from '@tinycld/core/client/lib/setup/types'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

const wizardStateSchema = z.object({
    startedAt: z.string(),
    acknowledged: z.array(z.string()),
    skipped: z.array(z.string()),
    completedAt: z.string().optional(),
})

/** How far the setup is: the value of the row `setup.wizard` of `core/settings`. */
export type WizardState = z.infer<typeof wizardStateSchema>

export interface StepStatus {
    id: string
    label: string
    /** Undefined while the step does not know if it shows. */
    isVisible: boolean | undefined
    /** Undefined while its data loads, and null when the step reads no data: `acknowledged` then decides. */
    isDone: boolean | undefined | null
}

/** Null for a value that is no state. */
export function parseWizardState(value: unknown): WizardState | null {
    return wizardStateSchema.safeParse(value).data ?? null
}

export const newWizardState = (startedAt: string): WizardState => ({
    startedAt,
    acknowledged: [],
    skipped: [],
})

/** Undefined while it loads. */
function stepIsDone(status: StepStatus, state: WizardState): boolean | undefined {
    if (status.isDone === null) return state.acknowledged.includes(status.id)
    return status.isDone
}

const addTo = (list: string[], id: string) => (list.includes(id) ? list : [...list, id])

/**
 * The state after Continue. A step whose data says "not done", or did not load yet, counts as skipped: else the same step
 * opens again, and Continue seems to do nothing. The mark "skipped" goes away only when the step is done.
 */
export function continueStep(state: WizardState, status: StepStatus): WizardState {
    if (status.isDone === null || status.isDone === true) {
        return {
            ...state,
            acknowledged: addTo(state.acknowledged, status.id),
            skipped: state.skipped.filter(id => id !== status.id),
        }
    }
    return skipStep(state, status.id)
}

export function skipStep(state: WizardState, id: string): WizardState {
    return { ...state, skipped: addTo(state.skipped, id) }
}

/** The end of the setup. A second end, from a tab that is behind, changes nothing. */
export function completeWizard(state: WizardState, at: string): WizardState {
    return { ...state, completedAt: state.completedAt ?? at }
}

function phaseOf(status: StepStatus, state: WizardState): 'done' | 'skipped' | 'todo' {
    if (stepIsDone(status, state)) return 'done'
    if (state.skipped.includes(status.id)) return 'skipped'
    return 'todo'
}

export function summarizeWizard(
    statuses: readonly StepStatus[],
    state: WizardState
): WizardSummary {
    const visible = statuses.filter(status => status.isVisible === true)
    const steps = visible.map(status => ({
        id: status.id,
        label: status.label,
        phase: phaseOf(status, state),
    }))
    return {
        steps,
        nextStepId: steps.find(step => step.phase === 'todo')?.id ?? null,
        doneCount: steps.filter(step => step.phase === 'done').length,
        total: steps.length,
        isSettled:
            statuses.every(status => status.isVisible !== undefined) &&
            visible.every(status => stepIsDone(status, state) !== undefined),
    }
}

interface OpeningFacts {
    role: string | null
    /** Null with no row, and with a row that cannot be read. */
    state: WizardState | null
    hasRow: boolean
    /** Somebody, or the seed, saved the name of the organization. */
    hasBranding: boolean
    /** False while one of the others is not known. */
    isSettled: boolean
}

/** If the app opens the steps of the setup in place of the start page. */
export function shouldOpenWizard({
    role,
    state,
    hasRow,
    hasBranding,
    isSettled,
}: OpeningFacts): boolean {
    if (!isSettled) return false
    // The rules let these two write the row. For another role, the steps would open at each start and never end
    if (role !== 'owner' && role !== 'admin') return false
    if (!hasRow) return !hasBranding
    return state !== null && state.completedAt === undefined
}
