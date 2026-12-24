// @vitest-environment happy-dom
// The order of the ends of the loads, and the native app. `tests/e2e/open-page.spec.ts` has the same with the real One.
import { goBack } from '@tinycld/core/client/internal/lib/page-moves'
import { openPage } from '@tinycld/core/client/lib/open-page'
import type { Href } from 'one'
import { Platform } from 'react-native'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setOS } from '../../../../tests/native-os'

const one = vi.hoisted(() => ({
    address: '/home',
    loaded: {} as Record<string, null>,
    loading: {} as Record<string, null>,
    preload: vi.fn<(address: string, loadsDocument?: boolean) => Promise<null> | undefined>(),
    router: { push: vi.fn(), navigate: vi.fn(), replace: vi.fn(), back: vi.fn() },
}))
vi.mock('one', () => ({
    Link: { resolveHref: (href: string) => href },
    router: one.router,
    routerStore: {
        get routeInfo() {
            return { unstable_globalHref: one.address }
        },
        normalizeLoaderPath: (address: string) => address,
        preloadedLoaderData: one.loaded,
        preloadingLoader: one.loading,
        preloadRoute: one.preload,
    },
}))

const files = new Map<string, (hasFiles: boolean) => Promise<void>>()
const open = (address: string, action?: 'push' | 'navigate' | 'replace') =>
    openPage(address as Href, action ? { action } : undefined)
const arrive = (address: string) => files.get(address)?.(true)
const fail = (address: string) => files.get(address)?.(false)

/** The browser has the address, as after a Back of the user. One hears it later. */
function browserGoesTo(address: string) {
    history.replaceState(null, '', address)
    window.dispatchEvent(new Event('popstate'))
}
/** Starts a load of the document from outside of `openPage`. With `stays`, a guard asked and the user stays. */
function startDocumentLoad({ stays }: { stays: boolean }) {
    const event = new Event('beforeunload', { cancelable: true })
    if (stays) event.preventDefault()
    window.dispatchEvent(event)
    vi.advanceTimersByTime(1)
}

const openDocument = vi.spyOn(location, 'assign')
const replaceDocument = vi.spyOn(location, 'replace')

beforeEach(() => {
    vi.useFakeTimers()
    openDocument.mockImplementation(() => {})
    replaceDocument.mockImplementation(() => {})
    history.replaceState(null, '', '/home')
    one.address = '/home'
    for (const action of ['push', 'navigate', 'replace'] as const) {
        one.router[action].mockImplementation((address: string) => {
            one.address = address
        })
    }
    one.preload.mockImplementation(address => {
        const { promise, resolve } = Promise.withResolvers<null>()
        files.set(address, async hasFiles => {
            if (hasFiles) one.loaded[address] = null
            resolve(null)
            await vi.advanceTimersByTimeAsync(0)
        })
        return promise
    })
})
afterEach(() => {
    goBack()
    startDocumentLoad({ stays: true })
    for (const map of [one.loaded, one.loading]) {
        for (const address of Object.keys(map)) delete map[address]
    }
    files.clear()
    vi.useRealTimers()
    vi.clearAllMocks()
})

it('moves when the files are there, and does not let One load a document', async () => {
    open('/a')
    expect(one.router.push).not.toHaveBeenCalled()
    await arrive('/a')
    expect(one.router.push).toHaveBeenCalledExactlyOnceWith('/a')
    expect(one.preload).toHaveBeenCalledExactlyOnceWith('/a')
})

it('moves in the press itself when the files are there already', () => {
    one.loaded['/a'] = null
    open('/a', 'replace')
    expect(one.router.replace).toHaveBeenCalledExactlyOnceWith('/a')
    expect(one.preload).not.toHaveBeenCalled()
})

it.each([
    ['last', ['/b', '/a']],
    ['first', ['/a', '/b']],
])('goes only to the page of the newer press when the files of the older one come %s', async (_, order) => {
    open('/a', 'navigate')
    open('/b')
    for (const address of order) await arrive(address)
    expect(one.router.push).toHaveBeenCalledExactlyOnceWith('/b')
    expect(one.router.navigate).not.toHaveBeenCalled()
})

it('moves one time after two presses of one link', async () => {
    open('/a')
    open('/a')
    await arrive('/a')
    // The browser gets the address of One only after the page shows
    open('/a')
    expect(one.router.push).toHaveBeenCalledOnce()
})

it('ends the older press at a press of the open page', async () => {
    open('/a')
    open('/home')
    await arrive('/a')
    expect(one.router.push).not.toHaveBeenCalled()
})

it('asks the guard again when it held the move', async () => {
    one.router.push.mockImplementation(() => {})
    open('/a')
    await arrive('/a')
    open('/a')
    expect(one.router.push).toHaveBeenCalledTimes(2)
})

describe('Back', () => {
    it.each([
        ['of the browser', () => browserGoesTo('/before')],
        ['of the app', goBack],
    ])('%s ends the older press', async (_, back) => {
        open('/a')
        back()
        await arrive('/a')
        expect(one.router.push).not.toHaveBeenCalled()
    })

    it('of the app does not end the press after it when the browser follows', async () => {
        goBack()
        one.address = '/before'
        open('/a')
        browserGoesTo('/before')
        await arrive('/a')
        expect(one.router.push).toHaveBeenCalledExactlyOnceWith('/a')
    })

    it('does not hide the link to the page that the user leaves', () => {
        one.loaded['/home'] = null
        browserGoesTo('/before')
        open('/home')
        expect(one.router.push).toHaveBeenCalledExactlyOnceWith('/home')
    })
})

describe('a new document', () => {
    it('opens the page when a file does not come', async () => {
        open('/a')
        await fail('/a')
        expect(openDocument).toHaveBeenCalledExactlyOnceWith('/a')
        expect(one.router.push).not.toHaveBeenCalled()
    })

    it('takes the place of the present page after a replace', async () => {
        open('/a', 'replace')
        await fail('/a')
        expect(replaceDocument).toHaveBeenCalledExactlyOnceWith('/a')
        expect(openDocument).not.toHaveBeenCalled()
    })

    it('is not necessary when One forgot the page, and not its files', async () => {
        open('/a?tab=all')
        one.loading['/a?tab=all'] = null
        await fail('/a?tab=all')
        expect(one.router.push).toHaveBeenCalledExactlyOnceWith('/a?tab=all')
        expect(openDocument).not.toHaveBeenCalled()
    })

    it('is not on its way when the browser shows this one again', async () => {
        open('/a')
        await fail('/a')
        window.dispatchEvent(new Event('pageshow'))
        one.loaded['/b'] = null
        open('/b')
        expect(one.router.push).toHaveBeenCalledExactlyOnceWith('/b')
    })

    it('does not open the page of an older press', async () => {
        open('/a')
        open('/b')
        await fail('/a')
        await arrive('/b')
        expect(openDocument).not.toHaveBeenCalled()
        expect(one.router.push).toHaveBeenCalledExactlyOnceWith('/b')
    })

    it.each(['/b', '/home'])('that loads gives its place to a press of %s', async address => {
        open('/a')
        await fail('/a')
        open(address)
        expect(openDocument).toHaveBeenLastCalledWith(address)
        expect(one.router.push).not.toHaveBeenCalled()
    })

    it('that loads again gives its place to a press before it', async () => {
        open('/a')
        startDocumentLoad({ stays: false })
        await arrive('/a')
        expect(openDocument).toHaveBeenCalledExactlyOnceWith('/a')
    })

    it('is not on its way when the user stays', async () => {
        startDocumentLoad({ stays: true })
        open('/a')
        await arrive('/a')
        expect(one.router.push).toHaveBeenCalledOnce()
        expect(openDocument).not.toHaveBeenCalled()
    })
})

describe('on native', () => {
    const web = Platform.OS
    beforeEach(() => setOS('ios'))
    afterEach(() => setOS(web))

    it.each([
        'push',
        'navigate',
        'replace',
    ] as const)('%s goes to One in the press itself', action => {
        open('/a', action)
        open('/a', action)
        expect(one.router[action].mock.calls).toEqual([['/a'], ['/a']])
        expect(one.preload).not.toHaveBeenCalled()
    })
})
