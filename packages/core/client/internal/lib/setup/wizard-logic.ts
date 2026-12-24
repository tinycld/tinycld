import type { WizardSummary } from '@tinycld/core/client/lib/setup/types'
import type { WizardState } from '@tinycld/core/shared/internal/lib/setup-wizard'

export interface StepStatus {
    id: string
    label: string
    /** Undefined while the step does not know if it shows. */
    isVisible: boolean | undefined
    /** Undefined while its data loads, and null when the step reads no data: `acknowledged` then decides. */
    isDone: boolean | undefined | null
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

interface SetupFacts {
    /** Null with no row, and with a row that cannot be read. */
    state: WizardState | null
    hasRow: boolean
    /** Somebody, or the seed, saved the branding: a name, a logo or a color. */
    hasBranding: boolean
}

/**
 * True when no step may open: the setup ended, or the server never needed one. The first save of the setup makes the row,
 * so a branding with no row is not from the setup. A step that opens there would make a row that has no end.
 */
export function isSetupOver({ state, hasRow, hasBranding }: SetupFacts): boolean {
    if (!hasRow) return hasBranding
    return state === null || state.completedAt !== undefined
}

interface OpeningFacts extends SetupFacts {
    role: string | null
    /** False while one of the others is not known. */
    isSettled: boolean
}

/** If the app opens the steps of the setup in place of the start page. Only for an owner, who can end the setup. */
export const shouldOpenWizard = ({ role, isSettled, ...facts }: OpeningFacts): boolean =>
    isSettled && role === 'owner' && !isSetupOver(facts)
