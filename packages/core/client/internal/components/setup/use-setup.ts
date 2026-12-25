import { addressOf } from '@tinycld/core/client/internal/lib/page-moves'
import { retryMissingAccess, useAccessFacts } from '@tinycld/core/client/internal/lib/pkg-access'
import { stepIdToParam } from '@tinycld/core/client/internal/lib/setup/registry'
import { useSetupSteps } from '@tinycld/core/client/internal/lib/setup/use-setup-steps'
import { useSetupWizardState } from '@tinycld/core/client/internal/lib/setup/use-setup-wizard-state'
import {
    isSetupOver,
    newWizardState,
    type StepStatus,
    summarizeWizard,
} from '@tinycld/core/client/internal/lib/setup/wizard-logic'
import { useStepAnswersStore } from '@tinycld/core/client/internal/lib/stores/step-answers-store'
import { useOpenAfterSave } from '@tinycld/core/client/internal/lib/use-open-after-save'
import { useOrgBranding } from '@tinycld/core/client/internal/lib/use-org-branding'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { appHref } from '@tinycld/core/client/lib/org-routes'
import type { WizardState } from '@tinycld/core/shared/internal/lib/setup-wizard'
import { useRef, useState } from 'react'

/** The address of one page of the setup: the param of a step, `next` or `done`. */
export const setupHref = (param: string) => appHref(`setup/${param}`)

export const openSetupStep = (id: string) => openPage(setupHref(stepIdToParam(id)))

// With no row, no step is done. The first action makes the row, with its own time.
const NOTHING_DONE = newWizardState('')

/** All that the pages of the setup know: the steps, how far the setup is, and what each step says. */
export function useSetup() {
    const steps = useSetupSteps()
    const wizard = useSetupWizardState()
    const branding = useOrgBranding()
    const answers = useStepAnswersStore(s => s.answers)
    const statuses = steps.steps.map(
        ({ id, label }): StepStatus => ({
            id,
            label,
            isVisible: answers[id]?.isVisible,
            isDone: answers[id]?.isDone,
        })
    )
    // With a row, the branding says nothing about the setup, so a failure of its read must not stop the steps
    const needsBranding = wizard.isReady && !wizard.hasRow
    const { state, hasRow } = wizard
    const access = useAccessFacts()
    // The steps are not ready without the access. After they were, a lost read takes no open step away.
    const needsAccess = !steps.isReady && access.state !== 'ready'
    const hasAccessFailed = needsAccess && access.state === 'failed'
    const retry = () => {
        if (hasAccessFailed) void retryMissingAccess()
        else void (needsBranding ? branding.retry() : wizard.retry())
    }
    return {
        steps,
        update: wizard.update,
        statuses,
        summary: summarizeWizard(statuses, state ?? NOTHING_DONE),
        /** False until `isOver` is known. */
        isReady: wizard.isReady && (!needsBranding || branding.isReady) && !needsAccess,
        isError: wizard.isError || (needsBranding && branding.isError) || hasAccessFailed,
        retry,
        /** The setup ended here, or in another tab, or by another owner. Or this server needs none. */
        isOver: isSetupOver({ state, hasRow, hasBranding: branding.branding !== null }),
    }
}

export type Setup = ReturnType<typeof useSetup>

/**
 * Saves the state that a press gives, and then runs `onSaved`. While one press is on its way, no other one counts. After a
 * failure, the user has a message and is still on the page.
 */
export function useSetupAction(update: Setup['update']) {
    // The state draws the buttons. The ref also stops a second press before the next render.
    const [isBusy, setIsBusy] = useState(false)
    const isOnItsWay = useRef(false)
    const run = async (change: (state: WizardState) => WizardState, onSaved?: () => void) => {
        if (isOnItsWay.current) return
        isOnItsWay.current = true
        setIsBusy(true)
        try {
            await update(change)
            onSaved?.()
        } catch {
            // `useSetupWizardState` told the user
        } finally {
            isOnItsWay.current = false
            setIsBusy(false)
        }
    }
    return { run, isBusy }
}

/**
 * Opens the next page of the setup after a save. The page of `param` and not the one at the call: a step can save its own
 * values before that. Pushed and not replaced, so that Back of the browser opens the last step again.
 */
export function useGoOn(param: string) {
    return useOpenAfterSave()(setupHref('next'), addressOf(setupHref(param)))
}
