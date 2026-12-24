import type { StepStatus } from '@tinycld/core/client/internal/lib/setup/wizard-logic'
import { create } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'

export type StepAnswers = Pick<StepStatus, 'isVisible' | 'isDone'>

interface StepAnswersState {
    /** By the id of the step. */
    answers: Readonly<Record<string, StepAnswers>>
    publish: (id: string, answers: StepAnswers) => void
    /** The hooks of the step stopped, so what they said gets old. */
    forget: (id: string) => void
}

/**
 * What the hooks of each step said last. The hooks of a step run in a component of its own (`StepProbes`), and the frame
 * of the setup reads all answers here.
 */
export const useStepAnswersStore = create<StepAnswersState>()(set => ({
    answers: {},
    publish: (id, { isVisible, isDone }) =>
        set(({ answers }) => {
            const last = answers[id]
            // A step can lose its answer while its data loads again, and the open step must not go away for that
            const next = {
                isVisible: isVisible ?? last?.isVisible,
                isDone: isDone === undefined ? last?.isDone : isDone,
            }
            return { answers: { ...answers, [id]: next } }
        }),
    forget: id => set(({ answers: { [id]: _gone, ...others } }) => ({ answers: others })),
}))
resetOnUserChange(useStepAnswersStore)
