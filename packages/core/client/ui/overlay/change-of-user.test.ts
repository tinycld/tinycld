// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { act, cleanup, render, screen } from '@testing-library/react'
import { currentDb } from '@tinycld/core/client/lib/data'
import { DataProvider, useDb } from '@tinycld/core/client/lib/data-context'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession } from '@tinycld/core/client/lib/session'
import { useRecord } from '@tinycld/core/client/lib/use-record'
import { useUsers } from '@tinycld/core/client/lib/use-users'
import { OverlayHost, OverlayPortal, OverlayProvider } from '@tinycld/core/client/ui/overlay'
import {
    startCoreServer,
    type TestServer,
    untilPasses,
} from '@tinycld/core/server/internal/test-server'
import { useEffect, useState } from 'react'
import { Platform, Text } from 'react-native'
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest'
import { h } from '../../../../../tests/element'

// As on native, where the app and not the page selects the server
vi.mock('@tinycld/core/client/internal/lib/page-origin', () => ({ pageOrigin: () => null }))

let first: TestServer
let second: TestServer

beforeAll(async () => {
    ;[first, second] = await Promise.all([startCoreServer(), startCoreServer()])
})
afterAll(async () => {
    setActiveServer(null)
    await Promise.all([first?.stop(), second?.stop()])
})

const webOS = Platform.OS

/** For each mount of the content of the sheet: the user it belongs to, and if that user was gone already. */
let mounts: { key: string | undefined; isClosed: boolean }[] = []
let openSheet = () => {}

afterEach(() => {
    cleanup()
    Platform.OS = webOS
    vi.restoreAllMocks()
    mounts = []
})

async function signInTo(server: TestServer): Promise<void> {
    setActiveServer(server.url)
    await currentSession()?.signIn('user@tinycld.org', 'TestUser1234!')
}

function OwnName({ testID }: { testID: string }) {
    const db = useDb()
    const { record } = useRecord(useUsers(), db?.userId)
    return h(Text, { testID }, record?.name ?? 'none')
}

function SheetContent() {
    const db = useDb()
    useEffect(() => {
        mounts.push({ key: db?.key, isClosed: db?.isClosed === true })
    }, [db])
    return h(OwnName, { testID: 'in-sheet' })
}

// As the frame of the app on a phone: the host of the sheets and the More drawer are below the records
function Frame() {
    const [isOpen, setOpen] = useState(false)
    openSheet = () => setOpen(true)
    const sheet = isOpen ? h(OverlayPortal, { host: 'sheet' }, h(SheetContent)) : null
    return h(
        'div',
        null,
        h(OwnName, { testID: 'on-page' }),
        h(OverlayHost, { name: 'sheet' }),
        sheet
    )
}

test.each([
    'ios',
    'android',
    'web',
] as const)('a layer that stays shows in the next host of its place (%s)', os => {
    Platform.OS = os
    const layer = h(OverlayPortal, { host: 'sheet' }, h(Text, { testID: 'layer' }, 'text'))
    const withHost = (key: string) =>
        h(OverlayProvider, null, layer, h(OverlayHost, { key, name: 'sheet' }))
    const view = render(withHost('one'))
    expect(screen.getAllByTestId('layer')).toHaveLength(1)
    view.rerender(withHost('two'))
    expect(screen.getAllByTestId('layer')).toHaveLength(1)
})

const nameIn = (testID: string) =>
    act(() => untilPasses(() => expect(screen.getByTestId(testID).textContent).toBe('Test User')))

test.each([
    { os: 'ios', isLoaded: true },
    { os: 'ios', isLoaded: false },
    // Here the content of a layer that goes away stays until its blur, but not for the user before
    { os: 'android', isLoaded: true },
    { os: 'android', isLoaded: false },
    { os: 'web', isLoaded: true },
    { os: 'web', isLoaded: false },
] as const)('a change of server with an open sheet starts no read as the old user (%o)', async params => {
    await signInTo(second)
    await signInTo(first)
    const old = currentDb()?.key
    Platform.OS = params.os
    const logged = vi.spyOn(console, 'error')
    render(h(OverlayProvider, null, h(DataProvider, null, h(Frame))))
    act(() => openSheet())
    if (params.isLoaded) {
        await nameIn('on-page')
        await nameIn('in-sheet')
    }

    await act(async () => setActiveServer(second.url))
    await nameIn('on-page')
    expect(currentDb()?.key).not.toBe(old)
    expect(screen.queryByTestId('in-sheet')).toBeNull()
    expect({ mounts, logged: logged.mock.calls }).toEqual({
        mounts: [{ key: old, isClosed: false }],
        logged: [],
    })
})
