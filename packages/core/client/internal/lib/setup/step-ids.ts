// No import in this file: Playwright loads it in plain Node. The steps are drawn with the same ids, so a spec and the
// screen cannot disagree.

export const CORE_STEP_IDS = {
    workspace: 'core:workspace',
    apps: 'core:apps',
    email: 'core:email',
    team: 'core:team',
} as const

// Continue has one id in all steps, inside the container of its step. So a spec needs no text of a button.
export const SETUP_CONTINUE_TEST_ID = 'setup-continue'

// Only with Skip does a spec pass a step that reads its state from data and that the spec does not fill
export const SETUP_SKIP_TEST_ID = 'setup-skip'

export const SETUP_WORKSPACE_NAME_TEST_ID = 'setup-workspace-name'
export const SETUP_INVITE_USERNAME_TEST_ID = 'setup-invite-username'
export const SETUP_INVITE_EMAIL_TEST_ID = 'setup-invite-email'
export const SETUP_INVITE_SEND_TEST_ID = 'setup-invite-send'
// The last screen is no step, so it has no container of a step
export const SETUP_DONE_TEST_ID = 'setup-done'
// It ends the setup and opens the app
export const SETUP_DONE_OPEN_TEST_ID = 'setup-done-open'

export function setupStepTestId(stepId: string): string {
    return `setup-step-${stepId}`
}

export const SETUP_BACK_TEST_ID = 'setup-back'
