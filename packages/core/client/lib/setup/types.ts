import type { ComponentType } from 'react'

/**
 * One step of the setup of a new server: the default export of a small module, which the manifest gives to the slot
 * `core.setupSteps`. Core loads it to know the place of the step, and `load` gives the step itself.
 */
export interface SetupStep {
    /** Lower-case letters, digits and `-`. One package cannot use an id two times. */
    id: string
    /** The name in the list of the steps. */
    label: string
    /**
     * A key of `fractional-indexing`, such as `a0V`. The steps of core have `a0` to `a3`, so there is room between them.
     * A step with no key comes last.
     */
    order?: string
    load: () => Promise<SetupStepModule>
}

export interface SetupStepProps {
    /** Call it when the save of the step succeeded. The next step opens. */
    next: () => void
}

/** The module of a step. Each hook is optional. */
export interface SetupStepModule {
    default: ComponentType<SetupStepProps>
    /** From the real data, and undefined while it loads. With no hook, the step is done after Continue. */
    useIsStepDone?: () => boolean | undefined
    /** Undefined while the answer loads: the step does not show yet, and the setup waits. With no hook, it always shows. */
    useIsStepVisible?: () => boolean | undefined
}

/**
 * What a package gives to the slot `core.setupTeam`: a part of the Team step, above the form that invites a person. For
 * example, a way to bring in the people of another service.
 */
export type SetupTeamPart = ComponentType

/** What a package that sends mail gives to the slot `core.mailSenders`: the Email step of the setup names it. */
export interface MailSender {
    /** True when it sends with the mail settings of the server, which the step sets. */
    usesServerMail: boolean
}

/** What the frame of the steps shows about them. */
export interface WizardSummary {
    steps: { id: string; label: string; phase: 'done' | 'skipped' | 'todo' }[]
    nextStepId: string | null
    doneCount: number
    total: number
    /** False while a step does not know if it shows or if it is done. */
    isSettled: boolean
}
