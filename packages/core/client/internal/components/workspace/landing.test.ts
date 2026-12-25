// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { Landing } from '@tinycld/core/client/internal/components/workspace/Landing'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { h } from '../../../../../../tests/element'

const app = vi.hoisted(() => ({
    apps: [{ href: '/a/shop' }],
    areKnown: true,
    access: 'ready' as 'loading' | 'failed' | 'ready',
    retry: vi.fn(),
    prompt: { isReady: true, href: null as string | null },
    shouldSetUp: false as boolean | undefined,
    /** Where each render sends the user. */
    targets: [] as unknown[],
}))
vi.mock('@tinycld/core/client/internal/lib/closed-packages', () => ({
    useAreAppsKnown: () => app.areKnown,
    useOpenApps: () => app.apps,
}))
vi.mock('@tinycld/core/client/internal/lib/pkg-access', () => ({
    useAccessFacts: () => ({ state: app.access }),
    retryMissingAccess: app.retry,
}))
vi.mock('@tinycld/core/client/internal/lib/use-saved-package-order', () => ({
    useSavedPackageOrder: () => ({ isReady: true, isError: false }),
}))
vi.mock('@tinycld/core/client/internal/lib/terms/use-terms-prompt', () => ({
    useTermsPrompt: () => app.prompt,
}))
vi.mock('@tinycld/core/client/internal/lib/setup/use-should-open-setup', () => ({
    useShouldOpenSetup: () => app.shouldSetUp,
}))
vi.mock('@tinycld/core/client/lib/landing-redirect', () => ({
    useLandingRedirect: (_from: string, target: unknown) => app.targets.push(target),
}))

beforeEach(() => {
    Object.assign(app, { areKnown: true, access: 'ready', shouldSetUp: false, targets: [] })
    app.prompt = { isReady: true, href: null }
})
afterEach(cleanup)

const TERMS = '/a/settings/package-terms'
// A new element for each render: with the same one, React does nothing
const start = () => h(Landing, { from: '/a' })

it('goes to the terms and never to an app before them', () => {
    app.prompt = { isReady: false, href: null }
    const { rerender } = render(start())
    app.prompt = { isReady: true, href: TERMS }
    rerender(start())
    expect(new Set(app.targets)).toEqual(new Set([null, TERMS]))
})

it('goes to the first app in the first render when there is nothing to ask', () => {
    render(start())
    expect(new Set(app.targets)).toEqual(new Set(['/a/shop']))
})

it('waits for the access of the user, and does not send the user to the settings before', () => {
    const { apps } = app
    Object.assign(app, { apps: [], access: 'loading' })
    const { rerender } = render(start())
    Object.assign(app, { apps, access: 'ready' })
    rerender(start())
    expect(new Set(app.targets)).toEqual(new Set([null, '/a/shop']))
})

it('shows a failed read of the access with a retry, and goes on when the retry works', () => {
    const { apps } = app
    Object.assign(app, { apps: [], access: 'failed' })
    const { rerender } = render(start())
    expect(new Set(app.targets)).toEqual(new Set([null]))
    expect(screen.queryByTestId('landing-failure')).not.toBeNull()
    act(() => screen.getByText('Try again').click())
    expect(app.retry).toHaveBeenCalledOnce()
    Object.assign(app, { apps, access: 'ready' })
    rerender(start())
    expect(app.targets.at(-1)).toBe('/a/shop')
})

it('goes to the setup, and never to an app or to the terms before it', () => {
    app.shouldSetUp = undefined
    app.prompt = { isReady: true, href: TERMS }
    const { rerender } = render(start())
    app.shouldSetUp = true
    // The setup itself waits for the apps
    app.areKnown = false
    rerender(start())
    expect(new Set(app.targets)).toEqual(new Set([null, '/a/setup/next']))
})
