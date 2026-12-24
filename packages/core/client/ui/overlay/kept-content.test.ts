// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
//
// On Android a layer that goes away stays until its blur is sent. The content of the user before must not.
import { OverlayProvider as DrawerHost } from '@gluestack-ui/core/overlay/creator'
import { act, cleanup, render, screen } from '@testing-library/react'
import { DataProvider } from '@tinycld/core/client/lib/data-context'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession } from '@tinycld/core/client/lib/session'
import { Drawer, DrawerContent } from '@tinycld/core/client/ui/drawer'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { resetLayers } from '@tinycld/core/client/ui/overlay/layer-stack'
import { Popover } from '@tinycld/core/client/ui/popover'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import type { ReactNode } from 'react'
import { Platform, TextInput } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { h } from '../../../../../tests/element'
import { setOS } from '../../../../../tests/native-os'

// As on native, where the app and not the page selects the server
vi.mock('@tinycld/core/client/internal/lib/page-origin', () => ({ pageOrigin: () => null }))

const noop = () => {}
const webOS = Platform.OS
let server: TestServer

beforeAll(async () => {
    server = await startCoreServer()
})
afterAll(() => server?.stop())

async function signIn() {
    setActiveServer(server.url)
    await currentSession()?.signIn('user@tinycld.org', 'TestUser1234!')
}

beforeEach(async () => {
    await signIn()
    setOS('android')
    // No frame comes, as in the background
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
})
afterEach(() => {
    cleanup()
    resetLayers()
    vi.useRealTimers()
    setActiveServer(null)
    Platform.OS = webOS
})

const field = h(TextInput, { testID: 'inner' })
const LAYERS = {
    drawer: isOpen => h(Drawer, { isOpen, onClose: noop }, h(DrawerContent, null, field)),
    popover: isOpen =>
        h(
            Popover,
            { anchor: { x: 1, y: 1 }, presentation: 'popover', isOpen, onOpenChange: noop },
            field
        ),
    'sheet with no content at its close': isOpen =>
        h(Sheet, { isOpen, onClose: noop }, isOpen ? field : null),
} satisfies Record<string, (isOpen: boolean) => ReactNode>
const ALL = Object.keys(LAYERS) as (keyof typeof LAYERS)[]

const app = (layer: ReactNode) =>
    h(
        GestureHandlerRootView,
        null,
        h(OverlayProvider, null, h(DrawerHost, null, h(DataProvider, null, layer)))
    )
const changeUser = () => act(async () => setActiveServer(null))
const isThere = () => screen.queryByTestId('inner') !== null

test.each(ALL)('an open %s goes at once when the user changes', async name => {
    render(app(LAYERS[name](true)))
    await act(async () => {})
    expect(isThere()).toBe(true)
    await changeUser()
    expect(isThere()).toBe(false)
})

test.each(ALL)('a %s of the next user waits for its blur again', async name => {
    const { rerender } = render(app(LAYERS[name](false)))
    await changeUser()
    await act(signIn)
    rerender(app(LAYERS[name](true)))
    await act(async () => {})
    expect(isThere()).toBe(true)
    rerender(app(LAYERS[name](false)))
    await act(async () => {})
    expect(isThere()).toBe(true)
    await act(async () => void vi.advanceTimersToNextFrame())
    expect(isThere()).toBe(false)
})

test.each(ALL)('a %s that waits for its blur goes at once when the user changes', async name => {
    const { rerender } = render(app(LAYERS[name](true)))
    await act(async () => {})
    rerender(app(LAYERS[name](false)))
    await act(async () => {})
    expect(isThere()).toBe(true)
    await changeUser()
    expect(isThere()).toBe(false)
})
