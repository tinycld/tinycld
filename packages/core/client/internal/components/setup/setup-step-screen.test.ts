// @vitest-environment happy-dom
//
// The steps that a package gives: one that throws, one that never answers, and one that comes late. The app of core alone
// has none of them, so no e2e test can show it.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SetupContinueButton } from '@tinycld/core/client/components/setup/wizard/SetupContinueButton'
import { SetupStepScreen } from '@tinycld/core/client/internal/components/setup/SetupStepScreen'
import {
    SETUP_CONTINUE_TEST_ID,
    SETUP_DONE_OPEN_TEST_ID,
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
    areStepsReady: true,
    state: null as unknown,
    branding: { branding: null as unknown, isReady: true, isError: false, retry: () => {} },
    people: { data: undefined as unknown[] | undefined, isReady: true, isError: false },
    update: vi.fn(),
    push: vi.fn(),
    access: 'ready' as 'loading' | 'failed' | 'ready',
    retryAccess: vi.fn(),
    /** Where the last page that shows no step sends the user. */
    target: undefined as unknown,
    role: { isReady: true, isError: false, isAdmin: true, isOwner: true, retry: () => {} },
}))
vi.mock('@tinycld/core/client/lib/open-page', () => ({ openPage: setup.push }))
vi.mock('@tinycld/core/client/components/DocumentTitle', () => ({ DocumentTitle: () => null }))
vi.mock('@tinycld/core/client/lib/landing-redirect', () => ({
    useLandingRedirect: (_from: string, target: unknown) => {
        setup.target = target
    },
}))
vi.mock('@tinycld/core/client/lib/use-current-role', () => ({ useCurrentRole: () => setup.role }))
vi.mock('@tinycld/core/client/internal/lib/pkg-access', () => ({
    useAccessFacts: () => ({ state: setup.access }),
    retryMissingAccess: setup.retryAccess,
}))
vi.mock('@tinycld/core/client/internal/lib/setup/use-setup-steps', () => ({
    useSetupSteps: () => ({
        steps: setup.steps,
        isReady: setup.areStepsReady,
        isError: setup.areStepsLost,
        retry: () => {},
    }),
}))
vi.mock('@tinycld/core/client/internal/lib/setup/use-setup-wizard-state', () => ({
    useSetupWizardState: () => ({
        state: setup.state,
        hasRow: setup.state !== null,
        isReady: true,
        isError: false,
        retry: () => {},
        update: setup.update,
    }),
}))
vi.mock('@tinycld/core/client/internal/lib/use-org-branding', () => ({
    useOrgBranding: () => setup.branding,
}))
vi.mock('@tinycld/core/client/internal/lib/closed-packages', () => ({ useOpenApps: () => [] }))
vi.mock('@tinycld/core/client/internal/lib/members/use-members', () => ({
    useMemberRows: () => setup.people,
}))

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
    setup.areStepsReady = true
    setup.access = 'ready'
    setup.retryAccess.mockClear()
    Object.assign(setup.branding, { branding: null, isReady: true, isError: false })
    Object.assign(setup.role, { isReady: true, isError: false, isAdmin: true, isOwner: true })
    Object.assign(setup.people, { data: [{}], isReady: true, isError: false })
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
        expect(setup.target).toBe('/a/setup/shop~stock')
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
        expect(setup.target).toBe('/a/setup/shop~stock')
        expect(logged).toHaveBeenCalledTimes(1)
    })

    it('waits for the answer of a step, and goes on without it when none comes', () => {
        vi.useFakeTimers()
        setup.steps = [step('plan', { useIsStepVisible: () => undefined }), step('stock')]
        render(open('next'))
        expect(setup.target).toBeNull()
        act(() => vi.advanceTimersByTime(10_000))
        expect(setup.target).toBe('/a/setup/shop~stock')
    })
})

it('shows a failed read of the access with a retry, and goes on when the retry works', () => {
    setup.areStepsReady = false
    setup.access = 'failed'
    const { rerender } = render(open('next'))
    expect(screen.queryByTestId('setup-failure')).not.toBeNull()
    act(() => screen.getByText('Try again').click())
    expect(setup.retryAccess).toHaveBeenCalledOnce()

    setup.access = 'ready'
    setup.areStepsReady = true
    setup.steps = [step('stock')]
    rerender(open('next'))
    expect(setup.target).toBe('/a/setup/shop~stock')
})

it.each([
    ['next', '/a/setup/shop~stock'],
    ['shop~plan', '/a/setup/next'],
])('the time for an answer on the page "%s" starts when the files of the steps are there', (param, target) => {
    vi.useFakeTimers()
    setup.areStepsReady = false
    setup.steps = [step('plan', { useIsStepVisible: () => undefined }), step('stock')]
    const { rerender } = render(open(param))
    act(() => vi.advanceTimersByTime(9_000))
    setup.areStepsReady = true
    rerender(open(param))
    act(() => vi.advanceTimersByTime(9_999))
    expect(setup.target).toBeNull()
    act(() => vi.advanceTimersByTime(1))
    expect(setup.target).toBe(target)
})

describe('a server with a branding and no row needs no setup', () => {
    beforeEach(() => {
        setup.steps = [step('plan')]
    })

    it.each(['next', 'done', 'shop~plan'])('so "%s" leads to the app', param => {
        setup.branding.branding = { name: 'Harbor' }
        render(open(param))
        expect(setup.target).toBe('/a')
        expect(shown('plan')).toBeNull()
        expect(screen.queryByTestId(SETUP_DONE_TEST_ID)).toBeNull()
    })

    it('and no step shows until the branding is known', () => {
        setup.branding.isReady = false
        const { rerender } = render(open('shop~plan'))
        expect(shown('plan')).toBeNull()
        setup.branding.isReady = true
        rerender(open('shop~plan'))
        expect(shown('plan')).not.toBeNull()
    })

    it('but a branding that comes later does not close the open step', () => {
        const { rerender } = render(open('shop~plan'))
        setup.branding.branding = { name: 'Harbor' }
        rerender(open('shop~plan'))
        expect(shown('plan')).not.toBeNull()
    })

    it('and with a row, a failure of the branding stops nothing', () => {
        setup.state = newWizardState('now')
        Object.assign(setup.branding, { isReady: false, isError: true })
        render(open('shop~plan'))
        expect(shown('plan')).not.toBeNull()
    })
})

describe('the end', () => {
    const press = () => fireEvent.click(screen.getByTestId(SETUP_DONE_OPEN_TEST_ID))

    it('is written by an owner, and the app opens', async () => {
        setup.state = newWizardState('now')
        const { rerender } = render(open('done'))
        await act(async () => press())
        expect(setup.state).toHaveProperty('completedAt')
        rerender(open('done'))
        expect(setup.target).toBe('/a')
    })

    it.each([
        ['loads', { data: undefined, isReady: false, isError: false }],
        ['fails', { data: undefined, isReady: false, isError: true }],
    ])('says nothing of the people while their read %s, and opens the app', async (_what, people) => {
        setup.state = newWizardState('now')
        Object.assign(setup.people, people)
        render(open('done'))
        const { textContent } = screen.getByTestId(SETUP_DONE_TEST_ID)
        expect(textContent).toContain('You can change each of these choices')
        expect(textContent).not.toContain('Your organization has')
        await act(async () => press())
        expect(setup.state).toHaveProperty('completedAt')
    })

    it('counts one person as one', () => {
        setup.state = newWizardState('now')
        render(open('done'))
        const { textContent } = screen.getByTestId(SETUP_DONE_TEST_ID)
        expect(textContent).toContain('Your organization has 1 person.')
    })

    it('is not written by an admin, and the app opens', async () => {
        setup.state = newWizardState('now')
        setup.role.isOwner = false
        render(open('done'))
        await act(async () => press())
        expect(setup.push).toHaveBeenCalledWith('/a')
        expect(setup.update).not.toHaveBeenCalled()
    })

    it.each([
        ['an admin, who saves nothing, can leave', false, 1],
        ['an owner, whose press saves the end, must wait', true, 0],
    ])('with no connection, %s', async (_who, isOwner, opened) => {
        setup.state = newWizardState('now')
        setup.role.isOwner = isOwner
        useConnectivityStore.setState({ isOnline: false })
        render(open('done'))
        await act(async () => press())
        expect(setup.push).toHaveBeenCalledTimes(opened)
        expect(setup.update).not.toHaveBeenCalled()
    })
})

describe('a page that did not load', () => {
    const settings = () => screen.queryByRole('link', { name: 'Go to the settings' })

    it('has a link to the settings only with the failure', () => {
        vi.useFakeTimers()
        Object.assign(setup.role, { isReady: false, isAdmin: false, isOwner: false })
        render(open('next'))
        expect(settings()).toBeNull()
        expect(screen.queryByRole('heading')).toBeNull()
        act(() => vi.advanceTimersByTime(10_000))
        expect(settings()).not.toBeNull()
        expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }))
    })
})

describe('a step', () => {
    it('that throws shows a message, and Skip leads on', async () => {
        setup.steps = [step('plan', { Component: throws }), step('stock')]
        render(open('shop~plan'))
        screen.getByTestId('setup-step-failure')
        const heading = screen.getByRole('heading', { level: 1, name: 'plan' })
        expect(document.activeElement).toBe(heading)
        expect(screen.queryByTestId(SETUP_CONTINUE_TEST_ID)).toBeNull()
        act(() => screen.getByTestId(SETUP_SKIP_TEST_ID).click())
        await waitFor(() => expect(setup.push).toHaveBeenCalledWith('/a/setup/next'))
        expect(setup.state).toMatchObject({ skipped: ['shop:plan'] })
    })

    it('keeps what the user typed when another step comes late, or its own answer goes away', () => {
        let isVisible: boolean | undefined = true
        const plan = step('plan', { useIsStepVisible: () => isVisible })
        setup.steps = [plan]
        const { rerender } = render(open('shop~plan'))
        fireEvent.change(screen.getByTestId('text'), { target: { value: 'Harbor' } })
        setup.steps = [step('first'), plan]
        rerender(open('shop~plan'))
        isVisible = undefined
        rerender(open('shop~plan'))
        expect(screen.getByTestId('text')).toHaveProperty('value', 'Harbor')
    })

    it('stays when another tab ends the setup, and does not open after the end', () => {
        setup.steps = [step('plan')]
        const { rerender, unmount } = render(open('shop~plan'))
        setup.state = { ...newWizardState('now'), completedAt: 'later' }
        rerender(open('shop~plan'))
        expect(shown('plan')).not.toBeNull()
        unmount()
        render(open('shop~plan'))
        expect(shown('plan')).toBeNull()
        expect(setup.target).toBe('/a')
    })

    it('that is not there leads to the next one', () => {
        setup.steps = [step('plan', { useIsStepVisible: () => false }), step('stock')]
        render(open('shop~plan'))
        expect(shown('plan')).toBeNull()
        expect(setup.target).toBe('/a/setup/next')
    })

    it('takes no second press while the first one saves, and takes one after a failure', async () => {
        const { promise, reject } = Promise.withResolvers<void>()
        setup.update.mockReturnValueOnce(promise)
        setup.steps = [step('plan')]
        render(open('shop~plan'))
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
    for (const param of ['next', 'done', 'shop~plan']) {
        setup.target = undefined
        const { unmount } = render(open(param))
        expect(setup.target).toBe('/a')
        expect(shown('plan')).toBeNull()
        unmount()
    }
})
