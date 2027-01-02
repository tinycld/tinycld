// @vitest-environment happy-dom
// The cases of the landing page that a browser run cannot reach: a change of the person with no sign-in form between,
// and a link that opens the phone app after a sign-out.
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const app = vi.hoisted(() => ({
    os: 'web',
    links: new Set<(event: { url: string }) => void>(),
}))

vi.mock('react-native', () => ({
    Platform: {
        get OS() {
            return app.os
        },
    },
    Linking: {
        addEventListener: (_type: string, listener: (event: { url: string }) => void) => {
            app.links.add(listener)
            return { remove: () => app.links.delete(listener) }
        },
    },
}))
// Node cannot load the native files of this package
vi.mock('one', () => ({ One: { Storage: localStorage } }))

const ANN = 'https://home.example.com ann'
const BOB = 'https://home.example.com bob'

beforeEach(() => {
    app.os = 'web'
    app.links.clear()
    sessionStorage.clear()
    // The store keeps the last person
    vi.resetModules()
})
afterEach(cleanup)

interface GateProps {
    screen: string | null
    person: string | null
}

/** The gate with the app open for Ann. */
async function openGate() {
    const { usePlaceOfAnother } = await import(
        '@tinycld/core/client/internal/lib/use-place-of-another'
    )
    const initialProps: GateProps = { screen: null, person: ANN }
    const hook = renderHook(({ screen, person }) => usePlaceOfAnother(screen, person), {
        initialProps,
    })
    const show = (screen: string | null, person: string | null) => hook.rerender({ screen, person })
    const isElsewhere = () => hook.result.current.isElsewhere
    const arrive = () => act(() => hook.result.current.arrive())
    return { show, isElsewhere, arrive }
}

const openLink = (url: string) =>
    act(() => {
        for (const listener of app.links) listener({ url })
    })

test('another person with no sign-in form between is elsewhere, until the move', async () => {
    const gate = await openGate()
    gate.show('starting', null)
    gate.show(null, BOB)
    expect(gate.isElsewhere()).toBe(true)
    gate.arrive()
    expect(gate.isElsewhere()).toBe(false)
    gate.show(null, ANN)
    expect(gate.isElsewhere()).toBe(true)
})

test('a switch to another server with a session keeps the place', async () => {
    const gate = await openGate()
    gate.show(null, 'https://other.example.com bob')
    expect(gate.isElsewhere()).toBe(false)
})

test.each([
    'tinycld://a/drive',
    'https://home.example.com/a/drive?folder=x',
])('on a phone, the link %s after a sign-out keeps its page for another person', async url => {
    app.os = 'ios'
    const gate = await openGate()
    gate.show('signIn', null)
    openLink(url)
    gate.show(null, BOB)
    expect(gate.isElsewhere()).toBe(false)
    expect(app.links.size).toBe(0)
})

test('on a phone, a link to a public page does not keep the place of another person', async () => {
    app.os = 'ios'
    const gate = await openGate()
    gate.show('signIn', null)
    openLink('https://home.example.com/p/drive/share/a/x')
    gate.show(null, BOB)
    expect(gate.isElsewhere()).toBe(true)
    gate.arrive()
    expect(app.links.size).toBe(0)
})
