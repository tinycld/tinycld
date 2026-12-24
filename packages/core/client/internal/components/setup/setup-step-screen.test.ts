// @vitest-environment happy-dom
//
// The steps that a package gives: one that throws, one that never answers, and one that comes late. The app of core alone
// has none of them, so no e2e test can show it.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SetupContinueButton } from '@tinycld/core/client/components/setup/wizard/SetupContinueButton'
import { SetupStepScreen } from '@tinycld/core/client/internal/components/setup/SetupStepScreen'
import {
    SETUP_CONTINUE_TEST_ID,
    SETUP_DONE_TEST_ID,
    SETUP_SKIP_TEST_ID,
    setupStepTestId,
} from '@tinycld/core/client/internal/lib/setup/step-ids'
import type { LoadedSetupStep } from '@tinycld/core/client/internal/lib/setup/use-setup-steps'
import { newWizardState } from '@tinycld/core/client/internal/lib/setup/wizard-logic'
import { log } from '@tinycld/core/client/lib/logger'
import type { SetupStepProps } from '@tinycld/core/client/lib/setup/types'
import { useConnectivityStore } from '@tinycld/core/client/lib/stores/connectivity-store'
import type { WizardState } from '@tinycld/core/shared/internal/lib/setup-wizard'
import { useState } from 'react'
import { TextInput } from 'react-native'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from '../../../../../../tests/element'

const setup = vi.hoisted(() => ({
    steps: [] as unknown[],
    areStepsLost: false,
    state: null as unknown,
    update: vi.fn(),
    push: vi.fn(),
    /** Where the last page that shows no step sends the user. */
    target: undefined as unknown,
    role: { isReady: true, isError: false, isAdmin: true, retry: () => {} },
}))
vi.mock('one', async importOriginal => ({
    ...(await importOriginal<object>()),
    router: { push: setup.push },
}))
vi.mock('@tinycld/core/client/lib/use-url', () => ({
    useReadCommittedUrl: () => () => null,
}))
vi.mock('@tinycld/core/client/components/DocumentTitle', () => ({ DocumentTitle: () => null }))
vi.mock('@tinycld/core/client/lib/landing-redirect', () => ({
    useLandingRedirect: (_from: string, target: unknown) => {
        setup.target = target
    },
}))
vi.mock('@tinycld/core/client/lib/use-current-role', () => ({ useCurrentRole: () => setup.role }))
vi.mock('@tinycld/core/client/internal/lib/setup/use-setup-steps', () => ({
    useSetupSteps: () => ({
        steps: setup.steps,
        isReady: true,
        isError: setup.areStepsLost,
        retry: () => {},
    }),
}))
vi.mock('@tinycld/core/client/internal/lib/setup/use-setup-wizard-state', () => ({
    useSetupWizardState: () => ({
        state: setup.state,
        isReady: true,
        isError: false,
        retry: () => {},
        update: setup.update,
    }),
}))
vi.mock('@tinycld/core/client/internal/lib/use-org-branding', () => ({
    useOrgBranding: () => ({ branding: null }),
}))
vi.mock('@tinycld/core/client/internal/lib/closed-packages', () => ({ useOpenApps: () => [] }))

function Fields({ next }: SetupStepProps) {
    const [text, setText] = useState('')
    return [
        h(TextInput, { key: 'text', testID: 'text', value: text, onChangeText: setText }),
        h(SetupContinueButton, { key: 'continue', onPress: next }),
    ]
}

const step = (id: string, parts: Partial<LoadedSetupStep> = {}): LoadedSetupStep => ({
    ...{ id: `shop:${id}`, package: 'shop', label: id, order: null, Component: Fields },
    ...{ useIsStepDone: () => null, useIsStepVisible: () => true },
    ...parts,
})
const throws = (): never => {
    throw new Error('broken step')
}

let logged: ReturnType<typeof vi.spyOn>

beforeEach(() => {
    logged = vi.spyOn(log, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    Object.assign(setup, { steps: [], areStepsLost: false, state: null, target: undefined })
    setup.role.isAdmin = true
    setup.update.mockReset().mockImplementation(async change => {
        setup.state = change((setup.state as WizardState | null) ?? newWizardState('now'))
    })
    setup.push.mockReset()
    useConnectivityStore.setState({ isOnline: true, isServerReachable: true })
})
afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
})

const open = (param: string) => h(SetupStepScreen, { param })
const shown = (id: string) => screen.queryByTestId(setupStepTestId(`shop:${id}`))

describe('the next step', () => {
    it('is the first one that is open, also with no row of the setup', () => {
        setup.steps = [step('plan', { useIsStepDone: () => true }), step('stock')]
        render(open('next'))
        expect(setup.target).toBe('/a/setup/shop.stock')
    })

    it('is the end when no step is open, and the app when the setup is over', () => {
        setup.steps = [step('plan')]
        setup.state = { ...newWizardState('now'), skipped: ['shop:plan'] }
        const { unmount } = render(open('next'))
        expect(setup.target).toBe('/a/setup/done')
        unmount()
        setup.state = { ...newWizardState('now'), completedAt: 'later' }
        render(open('next'))
        expect(setup.target).toBe('/a')
    })

    it('leaves out a step whose hook throws, and reports it one time', () => {
        setup.steps = [step('plan', { useIsStepVisible: throws }), step('stock')]
        const { rerender } = render(open('next'))
        rerender(open('next'))
        expect(setup.target).toBe('/a/setup/shop.stock')
        expect(logged).toHaveBeenCalledTimes(1)
    })

    it('waits for the answer of a step, and goes on without it when none comes', () => {
        vi.useFakeTimers()
        setup.steps = [step('plan', { useIsStepVisible: () => undefined }), step('stock')]
        render(open('next'))
        expect(setup.target).toBeNull()
        act(() => vi.advanceTimersByTime(10_000))
        expect(setup.target).toBe('/a/setup/shop.stock')
    })
})

describe('a step', () => {
    it('that throws shows a message, and Skip leads on', async () => {
        setup.steps = [step('plan', { Component: throws }), step('stock')]
        render(open('shop.plan'))
        screen.getByTestId('setup-step-failure')
        expect(screen.queryByTestId(SETUP_CONTINUE_TEST_ID)).toBeNull()
        act(() => screen.getByTestId(SETUP_SKIP_TEST_ID).click())
        await waitFor(() => expect(setup.push).toHaveBeenCalledWith('/a/setup/next'))
        expect(setup.state).toMatchObject({ skipped: ['shop:plan'] })
    })

    it('keeps what the user typed when another step comes late, or its own answer goes away', () => {
        let isVisible: boolean | undefined = true
        const plan = step('plan', { useIsStepVisible: () => isVisible })
        setup.steps = [plan]
        const { rerender } = render(open('shop.plan'))
        fireEvent.change(screen.getByTestId('text'), { target: { value: 'Harbor' } })
        setup.steps = [step('first'), plan]
        rerender(open('shop.plan'))
        isVisible = undefined
        rerender(open('shop.plan'))
        expect(screen.getByTestId('text')).toHaveProperty('value', 'Harbor')
    })

    it('stays when another tab ends the setup, and does not open after the end', () => {
        setup.steps = [step('plan')]
        const { rerender, unmount } = render(open('shop.plan'))
        setup.state = { ...newWizardState('now'), completedAt: 'later' }
        rerender(open('shop.plan'))
        expect(shown('plan')).not.toBeNull()
        unmount()
        render(open('shop.plan'))
        expect(shown('plan')).toBeNull()
        expect(setup.target).toBe('/a')
    })

    it('that is not there leads to the next one', () => {
        setup.steps = [step('plan', { useIsStepVisible: () => false }), step('stock')]
        render(open('shop.plan'))
        expect(shown('plan')).toBeNull()
        expect(setup.target).toBe('/a/setup/next')
    })

    it('takes no second press while the first one saves, and takes one after a failure', async () => {
        const { promise, reject } = Promise.withResolvers<void>()
        setup.update.mockReturnValueOnce(promise)
        setup.steps = [step('plan')]
        render(open('shop.plan'))
        const press = (id: string) => fireEvent.click(screen.getByTestId(id))
        press(SETUP_CONTINUE_TEST_ID)
        press(SETUP_CONTINUE_TEST_ID)
        press(SETUP_SKIP_TEST_ID)
        expect(setup.update).toHaveBeenCalledTimes(1)
        await act(async () => reject(new Error('refused')))
        expect(setup.push).not.toHaveBeenCalled()
        press(SETUP_CONTINUE_TEST_ID)
        await waitFor(() => expect(setup.push).toHaveBeenCalledTimes(1))
        expect(setup.state).toMatchObject({ acknowledged: ['shop:plan'], skipped: [] })
    })
})

it('a step that did not load does not hide the end, and the user can load it again', () => {
    setup.areStepsLost = true
    render(open('done'))
    screen.getByTestId(SETUP_DONE_TEST_ID)
    screen.getByTestId('setup-steps-failure')
})

it('a member goes to the app', () => {
    setup.role.isAdmin = false
    setup.steps = [step('plan')]
    for (const param of ['next', 'done', 'shop.plan']) {
        setup.target = undefined
        const { unmount } = render(open(param))
        expect(setup.target).toBe('/a')
        expect(shown('plan')).toBeNull()
        unmount()
    }
})
