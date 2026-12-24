// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { Landing } from '@tinycld/core/client/internal/components/workspace/Landing'
import { afterEach, expect, it, vi } from 'vitest'
import { h } from '../../../../../../tests/element'

const app = vi.hoisted(() => ({
    apps: [{ href: '/a/shop' }],
    areKnown: true,
    prompt: { isReady: true, href: null as string | null },
    /** Where each render sends the user. */
    targets: [] as unknown[],
}))
vi.mock('@tinycld/core/client/internal/lib/closed-packages', () => ({
    useAreAppsKnown: () => app.areKnown,
    useOpenApps: () => app.apps,
}))
vi.mock('@tinycld/core/client/internal/lib/use-saved-package-order', () => ({
    useSavedPackageOrder: () => ({ isReady: true, isError: false }),
}))
vi.mock('@tinycld/core/client/internal/lib/terms/use-terms-prompt', () => ({
    useTermsPrompt: () => app.prompt,
}))
vi.mock('@tinycld/core/client/lib/landing-redirect', () => ({
    useLandingRedirect: (_from: string, target: unknown) => app.targets.push(target),
}))

afterEach(() => {
    cleanup()
    app.targets = []
})

const start = h(Landing, { from: '/a' })

it('goes to the terms and never to an app before them', () => {
    app.prompt = { isReady: false, href: null }
    const { rerender } = render(start)
    app.prompt = { isReady: true, href: '/a/settings/package-terms' }
    rerender(h(Landing, { from: '/a' }))
    expect(new Set(app.targets)).toEqual(new Set([null, '/a/settings/package-terms']))
})

it('goes to the first app in the first render when there is nothing to ask', () => {
    app.prompt = { isReady: true, href: null }
    render(start)
    expect(new Set(app.targets)).toEqual(new Set(['/a/shop']))
})
