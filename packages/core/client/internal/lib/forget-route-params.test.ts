// @vitest-environment happy-dom
// The real navigators: a navigator that the sign-in form takes off the screen loses its state, and the order of that
// and of our code is the subject. The navigators of One on a phone are not: only a run on a device shows them.
import {
    BaseNavigationContainer,
    createNavigationContainerRef,
    createNavigatorFactory,
    useNavigationBuilder,
} from '@react-navigation/core'
import { StackRouter } from '@react-navigation/routers'
import { act, cleanup, render } from '@testing-library/react'
import {
    forgetRouteParams,
    KeepPlaces,
    useAtSignOut,
} from '@tinycld/core/client/internal/lib/forget-route-params'
import { create } from '@tinycld/core/client/lib/store'
import { createElement, Fragment, type ReactNode } from 'react'
import { afterEach, expect, test } from 'vitest'

function TestStack(props: { children: ReactNode }) {
    const { state, descriptors, render } = useNavigationBuilder(StackRouter, props)
    const screens = state.routes.map(route =>
        createElement(Fragment, { key: route.key }, descriptors[route.key].render())
    )
    return render(createElement(Fragment, null, screens))
}
const { Navigator, Screen } = createNavigatorFactory(TestStack as never)() as never as {
    Navigator: (props: { children: ReactNode }) => ReactNode
    Screen: (props: { name: string; component: () => ReactNode }) => ReactNode
}

const container = createNavigationContainerRef()
/** The screen that the gate shows in place of the app, or null. */
const useAccount = create<{ screen: string | null }>(() => ({ screen: null }))
const Page = () => null

const screens = (...list: [string, () => ReactNode][]) =>
    createElement(Navigator, {
        children: list.map(([name, component]) =>
            createElement(Screen, { key: name, name, component })
        ),
    })

const Things = () => screens(['index', Page], ['[id]', Page])

/** What `AuthGate` does around a screen of the root stack. */
function Gate({ children }: { children: ReactNode }) {
    const screen = useAccount(state => state.screen)
    useAtSignOut(screen, () => forgetRouteParams(container))
    return screen === null ? createElement(KeepPlaces, { container, children }) : null
}
const SignedIn = () => createElement(Gate, { children: screens(['things', Things]) })
const Other = () => createElement(Gate, { children: createElement(Page) })

function startApp() {
    useAccount.setState({ screen: null })
    render(
        createElement(BaseNavigationContainer, {
            ref: container,
            children: screens(['a/(app)', SignedIn], ['a/other/[key]', Other]),
        })
    )
}

const go = (...move: unknown[]) =>
    act(() => (container.navigate as (...m: unknown[]) => void)(...move))
const current = () => container.getCurrentRoute() as { name: string; params?: object } | undefined
const openThing = (id: string) =>
    go('a/(app)', {
        screen: 'things',
        params: { screen: '[id]', params: { id, q: 'private words' } },
    })
const show = async (screen: string | null) => {
    await act(async () => useAccount.setState({ screen }))
}
const setSignedIn = (isSignedIn: boolean) => show(isSignedIn ? null : 'signIn')
const everything = () => JSON.stringify(container.getRootState())

afterEach(cleanup)

test('after a sign-out, no route has a query param, and the page is the same after the sign-in', async () => {
    startApp()
    await openThing('7')
    expect(everything()).toContain('private')

    await setSignedIn(false)
    expect(everything()).not.toContain('private')

    await setSignedIn(true)
    expect(everything()).not.toContain('private')
    expect(current()?.name).toBe('[id]')
    expect(current()?.params).toEqual({ id: '7' })
})

test('a screen under the present one keeps no query param', async () => {
    startApp()
    await openThing('7')
    await go('a/other/[key]', { key: 'k1', from: 'private sender' })

    await setSignedIn(false)
    expect(everything()).not.toContain('private')
    await setSignedIn(true)
    expect(current()?.params).toEqual({ key: 'k1' })
    await act(() => container.goBack())
    expect(current()?.params).toEqual({ id: '7' })
})

// The next person to sign in can be another one: "Back to sign in" and a link of another account lead there
test.each([
    'setup',
    'code',
    'enroll',
    'noServer',
])('the screen "%s" in place of the app takes the query params away too', async screen => {
    startApp()
    await openThing('7')
    await show(screen)
    expect(everything()).not.toContain('private')
})

// A new connection and a server that does not answer: the same person comes back
test.each(['starting', 'unreachable'])('the screen "%s" keeps the query params', async screen => {
    startApp()
    await openThing('7')
    await show(screen)
    await show(null)
    expect(everything()).toContain('private')
})

test('a start with no session keeps the params of a link', async () => {
    useAccount.setState({ screen: 'signIn' })
    render(
        createElement(BaseNavigationContainer, {
            ref: container,
            initialState: { routes: [{ name: 'a/(app)', params: { q: 'of the link' } }] },
            children: screens(['a/(app)', SignedIn]),
        })
    )
    expect(everything()).toContain('of the link')
    await setSignedIn(true)
    expect(everything()).toContain('of the link')
})
