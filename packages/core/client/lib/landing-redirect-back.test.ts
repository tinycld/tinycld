// @vitest-environment happy-dom
// With the real One: a mock cannot tell which page its Back gives.
import { useLandingRedirect } from '@tinycld/core/client/lib/landing-redirect'
import { create } from '@tinycld/core/client/lib/store'
import { type Href, router, Slot } from 'one'
import { createApp } from 'one/headless'
import { createElement } from 'react'
import { beforeAll, expect, it, vi } from 'vitest'

vi.unmock('one')
vi.unmock('@react-navigation/native')

const text = (value: string) => createElement('p', null, value)
const page = (value: string) => async () => ({ default: () => text(value) })
const shown = () => document.querySelector('p')?.textContent

/** The landing page knows its target only when the test says it. */
const useTarget = create<{ target: Href | null }>()(() => ({ target: null }))

function Start() {
    const target = useTarget(state => state.target)
    useLandingRedirect('/', target)
    return text('start')
}

beforeAll(async () => {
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
})

/** Opens the start page, and waits for its entry in the history. */
async function openStart() {
    const entries = history.length
    await router.push('/' as Href)
    await vi.waitFor(() => expect(history.length).toBe(entries + 1))
    expect(shown()).toBe('start')
}

it.each([
    { name: 'presses a link and then Back', act: () => router.push('/chosen' as Href) },
    { name: 'presses Back', act: () => {} },
])('gives a page to a user who $name before the page of the move shows', async ({ act }) => {
    useTarget.setState({ target: null })
    // The Back must lead to the start page, so the history has it two times
    await openStart()
    await openStart()

    // The user is faster than React, which draws the page of a move in a later task
    const replace = router.replace
    const pagesAtBack: unknown[] = []
    const move = vi.spyOn(router, 'replace').mockImplementationOnce(href => {
        const moved = Promise.resolve(replace(href))
        void moved.then(act).then(() => {
            pagesAtBack.push(shown())
            history.back()
        })
        return moved
    })
    useTarget.setState({ target: '/home' as Href })

    await vi.waitFor(() => expect(shown()).toBe('home'), { timeout: 5_000 })
    expect(pagesAtBack).toEqual(['start'])
    expect(move).toHaveBeenCalledTimes(2)
    move.mockRestore()
})
