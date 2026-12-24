// The setup steps of a new server. A spec finds a step by its id and its buttons by their test ids, and never by a text,
// so that a new text of core breaks no spec of a package.
import type { Locator, Page } from '@playwright/test'
import {
    CORE_STEP_IDS,
    SETUP_BACK_TEST_ID,
    SETUP_CONTINUE_TEST_ID,
    SETUP_DONE_OPEN_TEST_ID,
    SETUP_DONE_TEST_ID,
    SETUP_INVITE_SEND_TEST_ID,
    SETUP_SKIP_TEST_ID,
    SETUP_WORKSPACE_NAME_TEST_ID,
    setupStepTestId,
} from '../../packages/core/client/internal/lib/setup/step-ids'
import { expect } from './harness/test'
import { appShell } from './helpers'
import { type PictureFile, pickFile } from './pictures'

export { CORE_STEP_IDS, SETUP_BACK_TEST_ID, SETUP_CONTINUE_TEST_ID, SETUP_SKIP_TEST_ID }

/** The frame of the setup while this step shows. Its buttons are inside. */
export const setupStep = (page: Page, stepId: string): Locator =>
    page.getByTestId(setupStepTestId(stepId))

/** The step that shows, whatever it is. The id of a step has a colon, and `setup-step-failure` has none. */
export const anySetupStep = (page: Page): Locator => page.getByTestId(/^setup-step-(?!link-)[^:]+:/)

export async function expectSetupStep(page: Page, stepId: string): Promise<void> {
    await expect(setupStep(page, stepId)).toBeVisible()
}

export async function continueSetupStep(page: Page, stepId: string): Promise<void> {
    await setupStep(page, stepId).getByTestId(SETUP_CONTINUE_TEST_ID).click()
}

/** Continues each step in this order. */
export async function continueSetupSteps(page: Page, stepIds: readonly string[]): Promise<void> {
    for (const stepId of stepIds) await continueSetupStep(page, stepId)
}

export async function skipSetupStep(page: Page, stepId: string): Promise<void> {
    await setupStep(page, stepId).getByTestId(SETUP_SKIP_TEST_ID).click()
}

/** The last page of the setup. It is no step. */
export const setupDone = (page: Page): Locator => page.getByTestId(SETUP_DONE_TEST_ID)

/** Ends the setup from its last page, and waits for the app. */
export async function openAppFromSetup(page: Page): Promise<void> {
    await setupDone(page).getByTestId(SETUP_DONE_OPEN_TEST_ID).click()
    await expect(appShell(page)).toBeVisible()
}

/** Skips each step that is still open, and then opens the app. */
export async function completeSetupBySkipping(page: Page): Promise<void> {
    const step = anySetupStep(page)
    const done = setupDone(page)
    await expect(step.or(done)).toBeVisible()
    while (await step.isVisible()) {
        const testId = (await step.getAttribute('data-testid')) ?? ''
        await step.getByTestId(SETUP_SKIP_TEST_ID).click()
        // Else the next press could be on the step that is on its way out
        await expect(page.getByTestId(testId)).toHaveCount(0)
        await expect(step.or(done)).toBeVisible()
    }
    await openAppFromSetup(page)
}

/** The name in the step `core:workspace`. */
export const setupWorkspaceName = (page: Page): Locator =>
    setupStep(page, CORE_STEP_IDS.workspace).getByTestId(SETUP_WORKSPACE_NAME_TEST_ID)

/** Selects a logo in the step `core:workspace` and saves its frame. `drawPicture` of `pictures.ts` makes a file. */
export async function attachSetupLogo(page: Page, file: PictureFile): Promise<void> {
    await pickFile(setupStep(page, CORE_STEP_IDS.workspace).getByTestId('avatar-upload'), file)
    await page.getByTestId('avatar-cropper-save').click()
    await expect(page.getByTestId('avatar-cropper-save')).toHaveCount(0)
}

/**
 * Sends one invite from the step `core:team`, and waits until the form is empty for the next one. `shownInvitePath` then
 * gives the path of the link.
 */
export async function inviteFromSetup(
    page: Page,
    { email, name = '' }: { email: string; name?: string }
): Promise<void> {
    const team = setupStep(page, CORE_STEP_IDS.team)
    await team.getByTestId('invite-name').fill(name)
    await team.getByTestId('invite-email').fill(email)
    await team.getByTestId(SETUP_INVITE_SEND_TEST_ID).click()
    await expect(team.getByTestId('invite-email')).toHaveValue('')
}
