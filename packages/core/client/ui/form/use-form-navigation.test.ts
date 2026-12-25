// @vitest-environment happy-dom
//
// On native a page stays mounted below the next one, so its form does not go away when the user leaves. The focus of a
// page comes from the real navigators, so this test fails when a new version of them changes the context.
import { FerrobaseError } from '@ferrobase/client'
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
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { handleMutationErrorsWithForm } from '@tinycld/core/client/lib/errors'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { useController, useForm } from '@tinycld/core/client/ui/form/use-form'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { Fragment, type ReactNode } from 'react'
import type { Control } from 'react-hook-form'
import { Platform, Text } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { h } from '../../../../../tests/element'
import { setOS } from '../../../../../tests/native-os'

const address = vi.hoisted(() => ({ pathname: '/edit' }))

// It gives all of `core`, and it also starts the parts of a device
vi.mock('@react-navigation/native', () => import('@react-navigation/core'))
vi.mock('@tinycld/core/client/lib/use-url', () => {
    const now = () => ({ pathname: address.pathname, params: {}, href: address.pathname })
    return { useUrl: now, useReadCommittedUrl: () => now }
})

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

interface Values {
    name: string
}
type Draw = (control: Control<Values>) => ReactNode

let refuse = () => {}
const notices: string[] = []

/** The form of a page or of a layout. `draw` gives what is below it. */
function NameForm({ draw }: { draw: Draw }) {
    const { control, setError, getValues, formState } = useForm<Values>({
        defaultValues: { name: '' },
    })
    const handle = handleMutationErrorsWithForm({ setError, getValues })
    refuse = () =>
        act(() =>
            handle(
                new FerrobaseError('rejected', 'This name is taken', undefined, {
                    reason: 'taken',
                    field: 'name',
                })
            )
        )
    return h(Fragment, null, h(Text, null, formState.errors.name?.message), draw(control))
}

function Field({ control }: { control: Control<Values> }) {
    useController({ control, name: 'name' })
    return h(Text, null, 'field')
}

const inDialog =
    (onClose: () => void): Draw =>
    control =>
        h(
            Dialog,
            { isOpen: true, onClose, title: 'Name', presentation: 'dialog' },
            h(Field, { control })
        )

const container = createNavigationContainerRef()
const move = (pathname: string, step: () => void) =>
    act(() => {
        address.pathname = pathname
        step()
    })
const goOn = () => move('/next', () => container.dispatch(CommonActions.navigate('next')))
const goBack = () => move('/edit', () => container.goBack())

const inHost = (content: ReactNode) =>
    h(GestureHandlerRootView, null, h(OverlayProvider, null, content))

/** The pages "edit" and "next". */
function openPages(edit: () => ReactNode, around = (pages: ReactNode) => pages) {
    const Pages = createNavigatorFactory(Stack)()
    const EditPage = () => edit()
    const NextPage = () => h(Text, null, 'next')
    const pages = [
        h(Pages.Screen, { key: 'edit', name: 'edit', component: EditPage }),
        h(Pages.Screen, { key: 'next', name: 'next', component: NextPage }),
    ]
    const navigator = h(Pages.Navigator, null, pages)
    render(inHost(h(BaseNavigationContainer, { ref: container }, around(navigator))))
}

const isInForm = () => screen.queryByText('This name is taken') !== null
const SHOWN_IN_FORM = { isInForm: true, notices: [] }
const SHOWN_AS_MESSAGE = { isInForm: false, notices: ['Name: This name is taken'] }
const shown = () => ({ isInForm: isInForm(), notices })

const webOS = Platform.OS

beforeEach(() => {
    // The host of the app then draws a dialog, above all pages
    setOS('ios')
    address.pathname = '/edit'
    notices.length = 0
    onTestFinished(onErrorNotice(({ body }: ErrorNotice) => notices.push(body)))
})
afterEach(() => {
    cleanup()
    Platform.OS = webOS
})

test('a refusal after the user left the page is one message', () => {
    openPages(() => h(NameForm, { draw: control => h(Field, { control }) }))
    goOn()
    refuse()
    expect(shown()).toEqual(SHOWN_AS_MESSAGE)
})

test('a refusal after the user came back is in the form', () => {
    openPages(() => h(NameForm, { draw: control => h(Field, { control }) }))
    goOn()
    goBack()
    refuse()
    expect(shown()).toEqual(SHOWN_IN_FORM)
})

test('a dialog over the page changes nothing', () => {
    openPages(() => h(NameForm, { draw: inDialog(() => {}) }))
    expect(screen.queryByText('field')).not.toBeNull()
    refuse()
    expect(shown()).toEqual(SHOWN_IN_FORM)
})

test('a dialog that hid when the user left does not get the refusal after the way back', () => {
    // As an owner that saves: it keeps the dialog
    openPages(() => h(NameForm, { draw: inDialog(() => {}) }))
    goOn()
    goBack()
    refuse()
    expect(shown()).toEqual(SHOWN_AS_MESSAGE)
})

test('a form of a layout counts as left when the page of its fields is left', () => {
    let control: Control<Values> | undefined
    const edit = () => (control ? h(Field, { control }) : null)
    const around = (pages: ReactNode) =>
        h(NameForm, {
            draw: given => {
                control = given
                return pages
            },
        })
    openPages(edit, around)
    goOn()
    refuse()
    expect(shown()).toEqual(SHOWN_AS_MESSAGE)
    notices.length = 0
    goBack()
    refuse()
    expect(shown()).toEqual(SHOWN_IN_FORM)
})

test('a form outside of all pages gets its refusal', () => {
    render(inHost(h(NameForm, { draw: control => h(Field, { control }) })))
    refuse()
    expect(shown()).toEqual(SHOWN_IN_FORM)
})
