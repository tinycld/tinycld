// @vitest-environment happy-dom
//
// The other tests of the overlays give the focus of a page by hand. This one takes it from the real navigators, so it
// fails when a new version of React Navigation changes the context that `useCloseOnNavigate` reads.
import {
    BaseNavigationContainer,
    CommonActions,
    createNavigationContainerRef,
    createNavigatorFactory,
    type DefaultNavigatorOptions,
    type ParamListBase,
    useNavigationBuilder,
} from '@react-navigation/core'
import { type StackNavigationState, StackRouter } from '@react-navigation/routers'
import { act, cleanup, render, screen } from '@testing-library/react'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { Fragment, useState } from 'react'
import { Text } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, beforeEach, describe, expect, type Mock, test, vi } from 'vitest'
import { h } from '../../../../../tests/element'

// It gives all of `core`, and it also starts the parts of a device
vi.mock('@react-navigation/native', () => import('@react-navigation/core'))
// Only the focus can hide a dialog here, and not the path
vi.mock('@tinycld/core/client/lib/use-url', () => {
    const url = { pathname: '/', params: {}, href: '/' }
    return { useUrl: () => url, useReadCommittedUrl: () => () => url }
})
vi.mock('one', async () => ({
    ...(await import('../../../../../tests/focus-effect')),
    useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}))

type StackProps = DefaultNavigatorOptions<
    ParamListBase,
    StackNavigationState<ParamListBase>,
    object,
    Record<string, never>,
    unknown
>

/** Each page stays mounted below the next one, as in the native stack. */
function Stack(props: StackProps) {
    const { state, descriptors, render: inNavigation } = useNavigationBuilder(StackRouter, props)
    const pages = state.routes.map(route =>
        h(Fragment, { key: route.key }, descriptors[route.key]?.render())
    )
    return inNavigation(pages)
}
const createStack = createNavigatorFactory(Stack)

const dialogs = new Map<string, { open: () => void; onClose: Mock<() => void> }>()

function dialogOf(name: string) {
    const onClose = vi.fn<() => void>()
    return function Owner() {
        const [isOpen, setIsOpen] = useState(false)
        dialogs.set(name, { open: () => setIsOpen(true), onClose })
        const close = () => {
            onClose()
            setIsOpen(false)
        }
        const text = h(Text, null, `in ${name}`)
        return h(Dialog, { isOpen, onClose: close, title: name, presentation: 'dialog' }, text)
    }
}

/** `before` runs in the same event as the open. */
function open(name: string, before = () => {}) {
    const dialog = dialogs.get(name)
    if (dialog === undefined) throw new Error(`no page made the dialog "${name}"`)
    dialog.onClose.mockClear()
    act(() => {
        before()
        dialog.open()
    })
    return {
        isShown: screen.queryByText(`in ${name}`) !== null,
        closes: dialog.onClose.mock.calls.length,
    }
}
const OPENS = { isShown: true, closes: 0 }
const STAYS_CLOSED = { isShown: false, closes: 1 }

const container = createNavigationContainerRef()
const goTo = (name: string, params?: object) =>
    act(() => container.dispatch(CommonActions.navigate(name, params)))

// The pages "list" and "record" are in the navigator of a package, below its layout. "settings" is beside the package,
// and "root" is outside of all pages.
beforeEach(() => {
    const Root = createStack()
    const Inner = createStack()
    const Layout = dialogOf('layout')
    const RootLayout = dialogOf('root')
    const pages = [
        h(Inner.Screen, { key: 'list', name: 'list', component: dialogOf('list') }),
        h(Inner.Screen, { key: 'record', name: 'record', component: dialogOf('record') }),
    ]
    const Package = () => h(Fragment, null, h(Layout), h(Inner.Navigator, null, pages))
    const root = [
        h(Root.Screen, { key: 'package', name: 'package', component: Package }),
        h(Root.Screen, { key: 'settings', name: 'settings', component: dialogOf('settings') }),
    ]
    const navigation = h(BaseNavigationContainer, { ref: container }, h(Root.Navigator, null, root))
    render(h(GestureHandlerRootView, null, h(OverlayProvider, null, navigation, h(RootLayout))))
})

afterEach(() => {
    cleanup()
    dialogs.clear()
})

describe('the dialog of', () => {
    test.each(['list', 'layout', 'root'])('"%s" opens on the first page', name => {
        expect(open(name)).toEqual(OPENS)
    })

    test.each(['record', 'layout', 'root'])('"%s" opens on the second page', name => {
        goTo('package', { screen: 'record' })
        expect(open(name)).toEqual(OPENS)
    })

    test('a page below another one opens only when the page has the focus again', () => {
        goTo('package', { screen: 'record' })
        expect(open('list')).toEqual(STAYS_CLOSED)
        act(() => container.goBack())
        expect(screen.queryByText('in list')).toBeNull()
        expect(open('list')).toEqual(OPENS)
    })

    // `docs/overlays.md` tells the page to open it when it has the focus
    test('a page does not open in the event that goes back to the page', () => {
        goTo('package', { screen: 'record' })
        expect(open('list', () => container.goBack())).toEqual(STAYS_CLOSED)
    })

    test.each(['list', 'layout'])('"%s" does not open below another page of the root', name => {
        goTo('settings')
        expect(open(name)).toEqual(STAYS_CLOSED)
    })

    test.each(['settings', 'root'])('"%s" opens on another page of the root', name => {
        goTo('settings')
        expect(open(name)).toEqual(OPENS)
    })
})
