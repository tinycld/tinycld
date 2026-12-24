// @vitest-environment happy-dom
//
// What `tests/e2e/setup-team.spec.ts` cannot hold still: a read of the people that is on its way, or that failed.
import { act, cleanup, render, renderHook, screen } from '@testing-library/react'
import TeamStep, {
    useIsStepDone,
    useIsStepVisible,
} from '@tinycld/core/client/internal/components/setup/steps/TeamStep'
import { useSetupFooterStore } from '@tinycld/core/client/internal/lib/stores/setup-footer-store'
import { useEffect, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from '../../../../../../../tests/element'

const person = (id: string, name: string) => ({
    id,
    name,
    email: `${id}@example.com`,
    role: 'member',
})

const given = vi.hoisted(() => ({
    rows: { data: [] as unknown[] | undefined, isReady: true, isError: false, retry: vi.fn() },
    role: { isReady: true, isError: false, isAdmin: true },
    onInvited: (_invite: unknown): void => {},
}))
vi.mock('@tinycld/core/client/internal/lib/members/use-members', async importOriginal => ({
    ...(await importOriginal<object>()),
    useMemberRows: () => given.rows,
}))
vi.mock('@tinycld/core/client/lib/use-current-role', () => ({ useCurrentRole: () => given.role }))
vi.mock('@tinycld/core/client/lib/quota/use-seat-usage', () => ({
    useSeatUsage: () => ({ used: 1, limit: 0, isAtLimit: false }),
}))
vi.mock('@tinycld/core/client/lib/members/use-invite-member', () => ({
    useInviteMember: ({ onInvited }: { onInvited: typeof given.onInvited }) => {
        given.onInvited = onInvited
        return { isBusy: false, send: () => {} }
    },
}))
vi.mock('@tinycld/core/client/components/members/InviteForm', () => ({ InviteForm: () => null }))
vi.mock('@tinycld/core/client/components/members/InviteLinkPanel', () => ({
    InviteLinkPanel: () => h('div', { 'data-testid': 'panel' }),
}))
vi.mock('one', async importOriginal => ({
    ...(await importOriginal<object>()),
    useFocusEffect: (effect: () => () => void) => {
        // The first one, as the real hook keeps it while its dependencies stay the same
        const [first] = useState(() => effect)
        useEffect(first, [first])
    },
}))

beforeEach(() => {
    Object.assign(given.rows, { data: [], isReady: true, isError: false })
    given.rows.retry.mockClear()
    given.role = { isReady: true, isError: false, isAdmin: true }
})
afterEach(cleanup)

describe('the step is done', () => {
    const isDone = () => renderHook(useIsStepDone).result.current

    it('with a second person', () => {
        given.rows.data = [person('a', 'Ann')]
        expect(isDone()).toBe(false)
        given.rows.data = [person('a', 'Ann'), person('b', 'Bo')]
        expect(isDone()).toBe(true)
    })

    it('or not, which is not known before the people are there', () => {
        Object.assign(given.rows, { data: undefined, isReady: false })
        expect(isDone()).toBeUndefined()
    })

    it('not after a read that failed: the setup must not wait for it', () => {
        Object.assign(given.rows, { data: undefined, isReady: false, isError: true })
        expect(isDone()).toBe(false)
    })
})

it('shows for an owner and an admin, and the setup does not wait for a role that failed', () => {
    const isVisible = () => renderHook(useIsStepVisible).result.current
    expect(isVisible()).toBe(true)
    given.role.isAdmin = false
    expect(isVisible()).toBe(false)
    given.role.isReady = false
    expect(isVisible()).toBeUndefined()
    given.role.isError = true
    expect(isVisible()).toBe(false)
})

describe('after an invite', () => {
    const LINK = 'https://example.com/a/accept-invite#token=secret'
    const ann = person('a', 'Ann')
    const bo = person('b', 'Bo')
    const step = () => h(TeamStep, { next: vi.fn() })
    const invite = () =>
        act(() =>
            given.onInvited({ person: bo, link: { url: LINK, expiresAt: 1, mailedTo: null } })
        )
    const panel = () => screen.queryByTestId('panel')

    it('a live region that was there before says it, also for the same name again, with no link', () => {
        const { container } = render(step())
        const region = container.querySelector('[aria-live="polite"]')
        expect(region?.textContent).toBe('')
        invite()
        expect(region?.textContent).toMatch(/^Bo is invited/)
        const first = region?.firstElementChild
        invite()
        expect(region?.textContent).toMatch(/^Bo is invited/)
        expect(region?.firstElementChild).not.toBe(first)
        expect(container.textContent).not.toContain(LINK)
    })

    it('the link waits for the row of the person, and goes away with it', () => {
        given.rows.data = [ann]
        const { rerender } = render(step())
        invite()
        // The answer came before the row
        expect(panel()).not.toBeNull()
        given.rows.data = [ann, bo]
        rerender(step())
        expect(panel()).not.toBeNull()
        // A list that loads again says nothing about the person
        Object.assign(given.rows, { data: undefined, isReady: false })
        rerender(step())
        expect(panel()).not.toBeNull()
        Object.assign(given.rows, { data: [ann], isReady: true })
        rerender(step())
        expect(panel()).toBeNull()
    })
})

it('says that the people did not load, and reads them again', () => {
    Object.assign(given.rows, { data: undefined, isReady: false, isError: true })
    render(h(TeamStep, { next: vi.fn() }))
    expect(useSetupFooterStore.getState().action).toMatchObject({ isDisabled: true })
    const failure = screen.getByTestId('setup-people-failure')
    act(() => failure.querySelector<HTMLElement>('[role="button"], button')?.click())
    expect(given.rows.retry).toHaveBeenCalledTimes(1)
})
