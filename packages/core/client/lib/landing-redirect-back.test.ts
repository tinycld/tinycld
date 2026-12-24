// @vitest-environment happy-dom
// With the real One: a mock cannot tell which page its Back gives.
import { useLandingRedirect } from '@tinycld/core/client/lib/landing-redirect'
import { type Href, router, Slot } from 'one'
import { createApp } from 'one/headless'
import { createElement } from 'react'
import { expect, it, vi } from 'vitest'

vi.unmock('one')
vi.unmock('@react-navigation/native')

const text = (value: string) => createElement('p', null, value)
const page = (value: string) => async () => ({ default: () => text(value) })
const shown = () => document.querySelector('p')?.textContent

/** The landing page knows its target only when the test says it. */
let target: Href | null = null

function Start() {
    useLandingRedirect('/', target)
    return text('start')
}

it('gives a page to a user who presses a link and then Back before the page of the move shows', async () => {
    history.replaceState(null, '', '/before')
    await createApp({
        routerRoot: 'app',
        routes: {
            '/app/_layout.tsx': async () => ({ default: () => createElement(Slot) }),
            '/app/index.tsx': async () => ({ default: Start }),
            '/app/before.tsx': page('before'),
            '/app/home.tsx': page('home'),
            '/app/chosen.tsx': page('chosen'),
        },
    })
    await vi.waitFor(() => expect(shown()).toBe('before'))
    await router.push('/' as Href)
    await vi.waitFor(() => expect(shown()).toBe('start'))

    // The user is faster than React, which draws the page of a move in a later task
    const replace = router.replace
    const pagesAtBack: unknown[] = []
    vi.spyOn(router, 'replace').mockImplementationOnce(async href => {
        await replace(href)
        await router.push('/chosen' as Href)
        pagesAtBack.push(shown())
        history.back()
    })
    // The Back must lead to the start page, so the history has it two times
    target = '/home' as Href
    await router.push('/' as Href)

    await vi.waitFor(() => expect(shown()).toBe('home'), { timeout: 5_000 })
    expect(pagesAtBack).toEqual(['start'])
})
