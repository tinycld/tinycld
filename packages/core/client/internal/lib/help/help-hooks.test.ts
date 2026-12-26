// @vitest-environment happy-dom
import type { HelpModule, PackageHelpTopic } from 'ferrobase:packages'
import { createCollection, localOnlyCollectionOptions } from '@tanstack/db'
import { onlineManager, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { useHelpBody } from '@tinycld/core/client/internal/lib/help/use-help-body'
import { useHelpSearch } from '@tinycld/core/client/internal/lib/help/use-help-search'
import { useHelpGroups, useHelpTopic } from '@tinycld/core/client/internal/lib/help/use-help-topics'
import { createQueryClient } from '@tinycld/core/client/internal/lib/query-client'
import { useThemeStore } from '@tinycld/core/client/internal/lib/stores/theme-store'
import type { Db } from '@tinycld/core/client/lib/data'
import { DbProvider } from '@tinycld/core/client/lib/data-context'
import type { IssueAddress } from '@tinycld/core/client/lib/help/types'
import { useReportIssue } from '@tinycld/core/client/lib/help/use-report-issue'
import schema from '@tinycld/core/schema'
import { createElement, type ReactNode } from 'react'
import { Image, Linking } from 'react-native'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

const { loadOrders, loadCards, loadAddress } = vi.hoisted(() => ({
    loadOrders: vi.fn<() => Promise<HelpModule>>(),
    loadCards: vi.fn<() => Promise<HelpModule>>(),
    loadAddress: vi.fn<() => Promise<{ default: IssueAddress }>>(),
}))

vi.mock('ferrobase:packages', () => {
    const topic = (
        id: string,
        load: () => Promise<HelpModule>,
        hiddenWhen: string | null
    ): PackageHelpTopic => ({
        id,
        topic: id.split(':')[1],
        title: id,
        summary: '',
        tags: [],
        order: null,
        hiddenWhen,
        load,
    })
    const entry = (name: string, help: PackageHelpTopic[]) => ({
        name,
        version: '2.0.0',
        mount: null,
        nav: null,
        settings: [],
        help,
    })
    const packages = [
        entry('core', []),
        entry('shop', [
            topic('shop:orders', loadOrders, null),
            topic('shop:cards', loadCards, 'pkg.shop.noCards'),
        ]),
        entry('stock', []),
    ]
    const entries = [{ slot: 'core.issueAddress', package: 'shop', order: 0, load: loadAddress }]
    const built = { version: '2.0.0', commit: '0a1b2c3d4e5f60718293a4b5c6d7e8f901234567' }
    return {
        packages,
        slot: (name: string) => (name === 'core.issueAddress' ? entries : []),
        build: { packages: { core: built, shop: built, stock: built } },
    }
})

const answered = vi.fn<(path: string) => Promise<Response>>()
const valuesOf = (noCards: boolean) =>
    Response.json({
        tokens: { 'shop-host': 'shop.example.com' },
        conditions: { 'pkg.shop.noCards': noCards },
    })
const CHUNK_ERROR = 'Failed to fetch dynamically imported module: https://x.test/assets/a.js'
const moduleOf = (body: string): HelpModule => ({ default: body, images: {} })

const noHiddenApps = () =>
    createCollection(
        localOnlyCollectionOptions({ getKey: (row: { id: string; package: string }) => row.id })
    )

function openFakeDb(userId = 'u1'): Db {
    const queryClient = createQueryClient()
    const hiddenApps = noHiddenApps()
    // The failures below come back at once
    queryClient.setDefaultOptions({ queries: { retryDelay: 1 } })
    // An owner: each app is open to this user
    const users = createCollection(
        localOnlyCollectionOptions({
            getKey: (row: { id: string; role: string }) => row.id,
            initialData: [{ id: userId, role: 'owner' }],
        })
    )
    const collectionOf = ({ package: name }: { package?: string }) =>
        name === 'core' ? hiddenApps : users
    return {
        url: 'https://one.example.com',
        userId,
        queryClient,
        context: { connection: null, userId, collection: collectionOf },
        fetch: answered,
    } as unknown as Db
}

function render<T>(hook: () => T, db = openFakeDb()) {
    const wrapper = ({ children }: { children: ReactNode }) =>
        createElement(DbProvider, { db }, children)
    return renderHook(hook, { wrapper })
}

const topicIds = () => useHelpGroups().flatMap(({ topics }) => topics.map(({ id }) => id))

beforeEach(() => {
    answered.mockReset().mockImplementation(async () => valuesOf(false))
    loadOrders.mockReset().mockResolvedValue(moduleOf('Count the zebra'))
    loadCards.mockReset().mockResolvedValue(moduleOf('Pay the lion'))
    loadAddress.mockReset().mockResolvedValue({ default: { url: 'https://example.com/shop' } })
})

afterEach(() => {
    cleanup()
    useThemeStore.setState({ preference: 'system' })
    vi.restoreAllMocks()
})

describe('useHelpGroups', () => {
    it('shows each topic until the server says that one is hidden', async () => {
        answered.mockImplementation(async () => valuesOf(true))
        const { result } = render(topicIds)
        expect(result.current).toEqual(['shop:orders', 'shop:cards'])
        await waitFor(() => expect(result.current).toEqual(['shop:orders']))
        expect(answered.mock.calls.map(([path]) => path)).toEqual(['/api/packages/help-values'])
    })

    it('leaves out the topics of an app that the owner turns off', async () => {
        const db = openFakeDb()
        const { result } = render(topicIds, db)
        expect(result.current).toEqual(['shop:orders', 'shop:cards'])
        const rows = db.context.collection({ package: 'core', collection: schema.hidden_apps })
        await act(async () => {
            rows.insert({ id: 'h1', package: 'shop' })
        })
        expect(result.current).toEqual([])
    })

    it('has each topic where nobody is signed in, such as in the setup of a new server', () => {
        const client = createQueryClient()
        const { result } = renderHook(topicIds, {
            wrapper: ({ children }: { children: ReactNode }) =>
                createElement(QueryClientProvider, { client }, children),
        })
        expect(result.current).toEqual(['shop:orders', 'shop:cards'])
        expect(answered).not.toHaveBeenCalled()
    })

    it('does not find a hidden topic by its id', async () => {
        answered.mockImplementation(async () => valuesOf(true))
        const { result } = render(() => [useHelpTopic('shop:cards'), useHelpTopic('shop:orders')])
        await waitFor(() => expect(result.current[0]).toBeNull())
        expect(result.current[1]?.id).toBe('shop:orders')
    })

    it('shows each topic after a failure, and the next reader asks again', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const db = openFakeDb()
        answered.mockImplementation(async () => new Response(null, { status: 500 }))
        const first = render(topicIds, db)
        await waitFor(() => expect(db.queryClient.isFetching()).toBe(0))
        expect(first.result.current).toEqual(['shop:orders', 'shop:cards'])
        first.unmount()

        answered.mockImplementation(async () => valuesOf(true))
        const second = render(topicIds, db)
        await waitFor(() => expect(second.result.current).toEqual(['shop:orders']))
    })

    it('logs a failure, which the values do not show', async () => {
        const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        answered.mockImplementation(async () => new Response(null, { status: 500 }))
        render(topicIds)
        const text = 'the server gave no help values'
        await waitFor(() =>
            expect(warned.mock.calls).toEqual([['[core.help.values]', text, { status: 500 }]])
        )
        const failure = new Error('boom')
        answered.mockRejectedValue(failure)
        render(topicIds)
        await waitFor(() =>
            expect(logged.mock.calls).toEqual([
                ['[query.error]', failure, { query: 'core.help.values' }],
            ])
        )
    })

    it('logs a server that a proxy did not reach as information', async () => {
        const told = vi.spyOn(console, 'info').mockImplementation(() => {})
        const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
        answered.mockImplementation(async () => new Response(null, { status: 502 }))
        render(topicIds)
        const text = 'a query could not reach the server'
        await waitFor(() =>
            expect(told.mock.calls).toEqual([
                ['[query.offline]', text, { query: 'core.help.values' }],
            ])
        )
        expect(warned).not.toHaveBeenCalled()
    })

    // The headers came, and then the connection went away
    it('logs an answer that stops in its body as information', async () => {
        const told = vi.spyOn(console, 'info').mockImplementation(() => {})
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        answered.mockImplementation(async () => {
            const body = new ReadableStream({
                start: stream => stream.error(new TypeError('network error')),
            })
            return new Response(body, { status: 200 })
        })
        render(topicIds)
        const text = 'a query could not reach the server'
        await waitFor(() =>
            expect(told.mock.calls).toEqual([
                ['[query.offline]', text, { query: 'core.help.values' }],
            ])
        )
        expect(logged).not.toHaveBeenCalled()
    })

    it('logs an answer with no JSON, and the next reader asks again', async () => {
        const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const db = openFakeDb()
        answered.mockImplementation(async () => new Response('<html>', { status: 200 }))
        const first = render(topicIds, db)
        const text = 'the server gave no help values'
        await waitFor(() =>
            expect(warned.mock.calls).toEqual([['[core.help.values]', text, { status: 200 }]])
        )
        await waitFor(() => expect(db.queryClient.isFetching()).toBe(0))
        first.unmount()

        answered.mockImplementation(async () => valuesOf(true))
        const second = render(topicIds, db)
        await waitFor(() => expect(second.result.current).toEqual(['shop:orders']))
    })

    it('asks one time for a session, and again for another user', async () => {
        const db = openFakeDb()
        const first = render(topicIds, db)
        await waitFor(() => expect(answered).toHaveBeenCalledTimes(1))
        await waitFor(() => expect(db.queryClient.isFetching()).toBe(0))
        first.unmount()
        render(topicIds, db)
        await waitFor(() => expect(db.queryClient.isFetching()).toBe(0))
        expect(answered).toHaveBeenCalledTimes(1)

        render(topicIds, openFakeDb('u2'))
        await waitFor(() => expect(answered).toHaveBeenCalledTimes(2))
    })
})

describe('useHelpBody', () => {
    const useOrders = () => {
        const topic = useHelpTopic('shop:orders')
        if (topic === null) throw new Error('no topic')
        return useHelpBody(topic)
    }

    it('gives the body with the values of this server', async () => {
        loadOrders.mockResolvedValue(moduleOf('`{{server-host}}` and {{shop-host}}, ⌘S'))
        const { result } = render(useOrders)
        expect(result.current).toMatchObject({ body: null, isError: false })
        await waitFor(() =>
            expect(result.current.body).toBe(`\`${location.hostname}\` and shop.example.com, ⌘S`)
        )
    })

    it('gives the image for the theme, and an empty one for a wrong path', async () => {
        const images = { 'images/a.png': '/a.png', 'images/a.dark.png': '/a.dark.png' }
        loadOrders.mockResolvedValue({ default: 'Text', images })
        useThemeStore.setState({ preference: 'light' })
        const { result } = render(useOrders)
        await waitFor(() => expect(result.current.body).toBe('Text'))
        const light = result.current.imageUri
        expect(light('./images/a.png')).toBe('/a.png')
        expect(light('images/b.png')).toMatch(/^data:/)
        expect(light('https://example.com/c.png')).toBe('https://example.com/c.png')
        act(() => useThemeStore.setState({ preference: 'dark' }))
        expect(result.current.imageUri('images/a.png')).toBe('/a.dark.png')
    })

    it('gives the address of an asset of a native build, whose images are numbers', async () => {
        // React Native Web does not have the function
        const native = {
            resolveAssetSource: (id: number) => (id === 7 ? { uri: 'asset:/7' } : undefined),
        }
        Object.assign(Image, native)
        onTestFinished(() => {
            Reflect.deleteProperty(Image, 'resolveAssetSource')
        })
        const images = { 'images/a.png': 7, 'images/lost.png': 8 }
        loadOrders.mockResolvedValue({ default: 'Text', images })
        const { result } = render(useOrders)
        await waitFor(() => expect(result.current.body).toBe('Text'))
        expect(result.current.imageUri('images/a.png')).toBe('asset:/7')
        expect(result.current.imageUri('images/lost.png')).toMatch(/^data:/)
    })

    it('keeps the function of the images, because a renderer can be kept for each', async () => {
        useThemeStore.setState({ preference: 'light' })
        const db = openFakeDb()
        const first = render(useOrders, db)
        await waitFor(() => expect(first.result.current.body).not.toBeNull())
        const { imageUri } = first.result.current
        first.rerender()
        expect(first.result.current.imageUri).toBe(imageUri)
        act(() => useThemeStore.setState({ preference: 'dark' }))
        expect(first.result.current.imageUri).not.toBe(imageUri)
        first.unmount()

        useThemeStore.setState({ preference: 'light' })
        const second = render(useOrders, db)
        expect(second.result.current.body).not.toBeNull()
        expect(second.result.current.imageUri).toBe(imageUri)
    })

    it('loads the body again by itself when the network is back', async () => {
        const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        onTestFinished(() => onlineManager.setOnline(true))
        onlineManager.setOnline(false)
        loadOrders.mockRejectedValue(new TypeError(CHUNK_ERROR))
        const { result } = render(useOrders)
        await waitFor(() => expect(result.current.isError).toBe(true))
        expect(warned.mock.calls).toEqual([
            ['[query.chunk]', CHUNK_ERROR, { query: 'core.help.topic' }],
        ])
        expect(logged).not.toHaveBeenCalled()

        loadOrders.mockResolvedValue(moduleOf('Here now'))
        act(() => onlineManager.setOnline(true))
        await waitFor(() => expect(result.current.body).toBe('Here now'))
    })

    it('tells that a body did not load, and loads it again', async () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        loadOrders.mockRejectedValue(new TypeError('no chunk'))
        const { result } = render(useOrders)
        await waitFor(() => expect(result.current.isError).toBe(true))
        expect(result.current.body).toBeNull()
        expect(logged).toHaveBeenCalled()

        loadOrders.mockResolvedValue(moduleOf('Here now'))
        act(() => result.current.retry())
        await waitFor(() => expect(result.current.body).toBe('Here now'))
        expect(result.current.isError).toBe(false)
    })
})

describe('useHelpSearch', () => {
    const search = (query: string, isActive = true) => {
        const db = openFakeDb()
        const wrapper = ({ children }: { children: ReactNode }) =>
            createElement(DbProvider, { db }, children)
        const hook = (props: { isActive: boolean }) => {
            const { topics, isLoading } = useHelpSearch(query, props)
            return { ids: topics.map(({ id }) => id), isLoading }
        }
        return renderHook(hook, { wrapper, initialProps: { isActive } })
    }

    it('loads the bodies only while it is active, and finds a title before that', async () => {
        expect(search('orders', false).result.current).toEqual({
            ids: ['shop:orders'],
            isLoading: false,
        })
        const { result, rerender } = search('zebra', false)
        expect(result.current).toEqual({ ids: [], isLoading: false })
        expect(loadOrders).not.toHaveBeenCalled()

        rerender({ isActive: true })
        expect(result.current).toEqual({ ids: [], isLoading: true })
        await waitFor(() =>
            expect(result.current).toEqual({ ids: ['shop:orders'], isLoading: false })
        )
    })

    it('finds the other bodies when one does not load, and does not wait for it', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        loadOrders.mockRejectedValue(new TypeError('no chunk'))
        const { result } = search('lion')
        await waitFor(() =>
            expect(result.current).toEqual({ ids: ['shop:cards'], isLoading: false })
        )
    })

    it('tells that a body did not load', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        loadOrders.mockRejectedValue(new TypeError('no chunk'))
        const { result } = render(() => useHelpSearch('zebra', { isActive: true }))
        expect(result.current.isIncomplete).toBe(false)
        await waitFor(() => expect(result.current.isIncomplete).toBe(true))
        expect(result.current).toMatchObject({ topics: [], isLoading: false })
    })
})

describe('useReportIssue', () => {
    const opened = () => vi.spyOn(Linking, 'openURL').mockResolvedValue(undefined)

    it('gives null for a package that is not installed', () => {
        expect(render(() => useReportIssue('mill')).result.current).toBeNull()
    })

    it('opens the repository of core for a package with no address', () => {
        const openURL = opened()
        render(() => useReportIssue('stock')).result.current?.()
        const url = new URL(openURL.mock.calls[0][0])
        expect(url.origin + url.pathname).toBe('https://github.com/tinycld/tinycld/issues/new')
        expect(url.searchParams.get('title')).toBe('[stock] ')
        const body = url.searchParams.get('body')
        expect(body).toContain('- **Package:** stock 2.0.0 (0a1b2c3)')
        expect(body).toContain('- **Core:** 2.0.0 (0a1b2c3)')
        expect(loadAddress).not.toHaveBeenCalled()
    })

    it('opens the address that the package gives, in the press itself', async () => {
        const openURL = opened()
        const db = openFakeDb()
        const { result } = render(() => useReportIssue('shop'), db)
        await waitFor(() => expect(loadAddress).toHaveBeenCalled())
        await waitFor(() => expect(db.queryClient.isFetching()).toBe(0))
        result.current?.()
        expect(openURL.mock.calls[0][0]).toMatch(/^https:\/\/example\.com\/shop\/issues\/new\?/)
    })

    it('takes the repository of core when the address does not load, and logs it', async () => {
        const openURL = opened()
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        const failure = new TypeError('no chunk')
        loadAddress.mockRejectedValue(failure)
        const { result } = render(() => useReportIssue('shop'))
        await waitFor(() => expect(logged).toHaveBeenCalled())
        expect(logged.mock.calls).toEqual([
            ['[core.help.issue-address]', failure, { package: 'shop' }],
        ])
        result.current?.()
        expect(openURL.mock.calls[0][0]).toMatch(/^https:\/\/github\.com\/tinycld\/tinycld\//)
    })

    it.each([
        'http://example.com/shop',
        'javascript:alert(1)',
        'example.com/shop',
        '',
    ])('takes the repository of core for the address "%s", and logs it', async url => {
        const openURL = opened()
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        loadAddress.mockResolvedValue({ default: { url } })
        const { result } = render(() => useReportIssue('shop'))
        await waitFor(() => expect(logged).toHaveBeenCalled())
        expect(logged.mock.calls).toEqual([
            ['[core.help.issue-address]', expect.any(Error), { package: 'shop' }],
        ])
        result.current?.()
        expect(openURL.mock.calls[0][0]).toMatch(/^https:\/\/github\.com\/tinycld\/tinycld\//)
    })

    it('logs a wrong address one time, also when the row shows again', async () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        loadAddress.mockResolvedValue({ default: { url: 'http://example.com/again' } })
        const db = openFakeDb()
        const first = render(() => useReportIssue('shop'), db)
        await waitFor(() => expect(logged).toHaveBeenCalledTimes(1))
        first.unmount()
        render(() => useReportIssue('shop'), db)
        await waitFor(() => expect(loadAddress).toHaveBeenCalledTimes(2))
        await waitFor(() => expect(db.queryClient.isFetching()).toBe(0))
        expect(logged).toHaveBeenCalledTimes(1)
    })

    it('takes the address of the package when the network is back', async () => {
        const openURL = opened()
        const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        onTestFinished(() => onlineManager.setOnline(true))
        onlineManager.setOnline(false)
        loadAddress.mockRejectedValue(new TypeError(CHUNK_ERROR))
        const db = openFakeDb()
        const { result } = render(() => useReportIssue('shop'), db)
        await waitFor(() =>
            expect(warned.mock.calls).toEqual([
                ['[core.help.issue-address]', `TypeError: ${CHUNK_ERROR}`, { package: 'shop' }],
            ])
        )
        expect(logged).not.toHaveBeenCalled()
        await waitFor(() => expect(db.queryClient.isFetching()).toBe(0))

        loadAddress.mockResolvedValue({ default: { url: 'https://example.com/shop' } })
        act(() => onlineManager.setOnline(true))
        await waitFor(() => expect(loadAddress).toHaveBeenCalledTimes(2))
        await waitFor(() => expect(db.queryClient.isFetching()).toBe(0))
        result.current?.()
        expect(openURL.mock.calls[0][0]).toMatch(/^https:\/\/example\.com\/shop\//)
    })

    it('logs a browser that does not open', async () => {
        const failure = new Error('no browser')
        vi.spyOn(Linking, 'openURL').mockRejectedValue(failure)
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        render(() => useReportIssue('stock')).result.current?.()
        await waitFor(() =>
            expect(logged).toHaveBeenCalledWith('[core.help.open-issue]', failure, {
                package: 'stock',
            })
        )
    })
})
