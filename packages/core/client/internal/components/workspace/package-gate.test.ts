// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { PackageGate } from '@tinycld/core/client/internal/components/workspace/PackageGate'
import { Text } from 'react-native'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { h } from '../../../../../../tests/element'

const NONE = vi.hoisted(() => new Set<string>())
const SHOP = new Set(['shop'])
const TERMS = { version: '2', body: 'You agree.' }
const ENTRY = { ...TERMS, package: 'shop', name: 'Shop', state: 'pending', isDeclined: false }

const terms = vi.hoisted(() => ({
    facts: { declared: NONE, unknown: NONE, failed: NONE, pending: NONE },
    retry: vi.fn(),
    declared: new Map<string, unknown>(),
    list: {
        entries: [] as unknown[],
        areDecisionsKnown: true,
        isError: false,
        retry: vi.fn(),
    },
    decide: vi.fn(),
    isPending: false,
    /** The end of a decision, as the hook tells it. */
    onDecided: (_decision: string) => {},
}))
vi.mock('@tinycld/core/client/internal/lib/terms/use-package-terms', () => ({
    retryMissingTerms: terms.retry,
    useTermsFacts: () => terms.facts,
    useAppName: () => 'Shop',
    usePackageTermsList: () => terms.list,
    useTermsDecision: ({ onDecided }: { onDecided: () => void }) => {
        terms.onDecided = onDecided
        return { decide: terms.decide, isPending: terms.isPending }
    },
}))
vi.mock('@tinycld/core/client/internal/lib/terms/declared-terms', () => ({
    useDeclaredTerms: () => ({ terms: terms.declared, failed: NONE }),
    declaredTerms: () => [],
}))

const read = vi.hoisted(() => ({ hidden: new Set<string>() }))
vi.mock('@tinycld/core/client/internal/lib/use-hidden-apps', () => ({
    useHiddenNames: () => ({ ...read, isReady: true, isError: false, retry: () => {} }),
}))
const user = vi.hoisted(() => ({ isOwner: false, isReady: true, isError: false, retry: vi.fn() }))
vi.mock('@tinycld/core/client/lib/use-current-role', () => ({ useCurrentRole: () => user }))
vi.mock('@tinycld/core/client/lib/use-writes-available', () => ({
    useWritesAvailable: () => ({ available: true, reason: '' }),
}))
vi.mock('@tinycld/core/client/components/PressableLink', () => ({ PressableLink: () => null }))
const push = vi.hoisted(() => vi.fn())
vi.mock('one', async original => ({ ...(await original<object>()), router: { push } }))

const facts = terms.facts
beforeEach(() => {
    terms.facts = { ...facts, declared: SHOP }
    terms.declared = new Map([['shop', TERMS]])
    Object.assign(terms.list, { entries: [ENTRY], areDecisionsKnown: true, isError: false })
    terms.isPending = false
})
afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    read.hidden = new Set()
    Object.assign(user, { isOwner: false, isReady: true, isError: false })
})

const gate = (name: string) => h(PackageGate, { name }, h(Text, null, 'the page'))
const page = () => screen.queryByText('the page')
const press = (name: string) => act(() => screen.getByTestId(name).click())

it('tells a screen reader that the open page closes', () => {
    const { container, rerender } = render(gate('shop'))
    // A screen reader can miss a live region that comes with its text in it
    const region = container.querySelector('[aria-live="polite"]')
    expect(region?.textContent).toBe('')
    expect(page()).not.toBeNull()

    read.hidden = SHOP
    rerender(gate('shop'))
    expect(region?.isConnected).toBe(true)
    expect(region?.textContent).toBe('This app is turned off.')
    expect(page()).toBeNull()

    read.hidden = NONE
    rerender(gate('shop'))
    expect(region?.textContent).toBe('')
    expect(page()).not.toBeNull()
})

it('mounts the page of an app with terms only after the acceptance', () => {
    const { facts } = terms
    terms.facts = { ...facts, unknown: SHOP }
    const { container, rerender } = render(gate('shop'))
    const region = container.querySelector('[aria-live="polite"]')
    expect(region?.textContent).toBe('')
    expect(page()).toBeNull()

    terms.facts = { ...facts, pending: SHOP }
    rerender(gate('shop'))
    expect(region?.textContent).toBe('Waiting for the owner to accept the terms of Shop.')
    expect(page()).toBeNull()

    terms.facts = facts
    rerender(gate('shop'))
    expect(region?.textContent).toBe('')
    expect(page()).not.toBeNull()
})

it('reads the state again after a failure', () => {
    terms.facts = { ...terms.facts, unknown: SHOP, failed: SHOP }
    render(gate('shop'))
    expect(screen.queryByText('This page did not load.')).not.toBeNull()
    act(() => screen.getByText('Try again').click())
    expect(terms.retry).toHaveBeenCalledOnce()
    expect(page()).toBeNull()
})

it('tells each user that nobody can read the terms', () => {
    terms.facts = { ...terms.facts, pending: SHOP }
    terms.declared = new Map([['shop', null]])
    const text = 'The terms of this app cannot be read. Tell your administrator.'
    const { rerender } = render(gate('shop'))
    expect(screen.queryByText(text)).not.toBeNull()
    user.isOwner = true
    rerender(gate('shop'))
    expect(screen.queryByText(text)).not.toBeNull()
    expect(screen.queryByTestId('pkg-terms-agree')).toBeNull()
})

it('says nothing about the owner before the role is known', () => {
    terms.facts = { ...terms.facts, pending: SHOP }
    user.isReady = false
    const { rerender } = render(gate('shop'))
    expect(screen.queryByTestId('pkg-terms-waiting')).toBeNull()
    user.isError = true
    rerender(gate('shop'))
    act(() => screen.getByText('Try again').click())
    expect(user.retry).toHaveBeenCalledOnce()
})

it('lets the owner agree only when the text shows', () => {
    terms.facts = { ...terms.facts, pending: SHOP }
    user.isOwner = true
    terms.list.entries = []
    const { rerender } = render(gate('shop'))
    expect(screen.queryByTestId('pkg-terms-agree')).toBeNull()

    Object.assign(terms.list, { entries: [ENTRY], areDecisionsKnown: false })
    rerender(gate('shop'))
    expect(screen.queryByTestId('pkg-terms-agree')).toBeNull()

    terms.list.areDecisionsKnown = true
    rerender(gate('shop'))
    expect(screen.queryByText('You agree.')).not.toBeNull()
    press('pkg-terms-agree')
    const input = { package: 'shop', version: '2', decision: 'accepted' }
    expect(terms.decide).toHaveBeenCalledExactlyOnceWith(input)

    terms.isPending = true
    rerender(gate('shop'))
    for (const id of ['pkg-terms-agree', 'pkg-terms-decline', 'pkg-terms-later']) press(id)
    expect(terms.decide).toHaveBeenCalledOnce()
    expect(push).not.toHaveBeenCalled()
})

it('leads the owner to the list after a decline, and to the start page with no decision', () => {
    terms.facts = { ...terms.facts, pending: SHOP }
    user.isOwner = true
    render(gate('shop'))
    act(() => terms.onDecided('accepted'))
    expect(push).not.toHaveBeenCalled()
    act(() => terms.onDecided('declined'))
    expect(push).toHaveBeenLastCalledWith('/a/settings/package-terms')
    press('pkg-terms-later')
    expect(push).toHaveBeenLastCalledWith('/a')
    expect(terms.decide).not.toHaveBeenCalled()
})
