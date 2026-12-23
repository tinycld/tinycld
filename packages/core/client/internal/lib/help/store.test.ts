import { useHelpStore } from '@tinycld/core/client/internal/lib/help/store'
import { currentDb } from '@tinycld/core/client/lib/data'
import { closeHelp, openHelp, openHelpPackage } from '@tinycld/core/client/lib/help/open-help'
import { useHelpSearchStore } from '@tinycld/core/client/lib/help/search-store'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession } from '@tinycld/core/client/lib/session'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished } from 'vitest'

const help = () => useHelpStore.getState()
const search = () => useHelpSearchStore.getState()

beforeEach(() => {
    useHelpStore.setState(useHelpStore.getInitialState(), true)
    useHelpSearchStore.setState(useHelpSearchStore.getInitialState(), true)
})

describe('useHelpStore', () => {
    it('starts closed', () => {
        expect(help()).toMatchObject({
            isOpen: false,
            topicId: null,
            packageName: null,
            cameFrom: null,
        })
    })

    it('opens a topic with no way back', () => {
        openHelp('core:themes')
        expect(help()).toMatchObject({
            isOpen: true,
            mode: 'topic',
            topicId: 'core:themes',
            packageName: null,
            cameFrom: null,
        })
    })

    it('replaces the topic that is open', () => {
        openHelp('core:themes')
        openHelp('core:sharing')
        expect(help().topicId).toBe('core:sharing')
    })

    it('opens the list of a package', () => {
        openHelpPackage('shop')
        expect(help()).toMatchObject({
            isOpen: true,
            mode: 'package',
            packageName: 'shop',
            topicId: null,
            cameFrom: null,
        })
    })

    it('goes from the list to a topic and back', () => {
        openHelpPackage('shop')
        help().navigateToTopic('shop:orders')
        expect(help()).toMatchObject({ mode: 'topic', topicId: 'shop:orders', cameFrom: 'shop' })
        help().back()
        expect(help()).toMatchObject({
            mode: 'package',
            packageName: 'shop',
            topicId: null,
            cameFrom: null,
        })
    })

    it('has no way back from a topic that opens over the list', () => {
        openHelpPackage('shop')
        openHelp('core:themes')
        expect(help()).toMatchObject({
            topicId: 'core:themes',
            packageName: null,
            cameFrom: null,
        })
        help().back()
        expect(help().topicId).toBe('core:themes')
    })

    it('keeps its content at a close, because the drawer shows it while it moves out', () => {
        openHelpPackage('shop')
        closeHelp()
        expect(help()).toMatchObject({ isOpen: false, mode: 'package', packageName: 'shop' })
        help().navigateToTopic('shop:orders')
        closeHelp()
        expect(help()).toMatchObject({
            isOpen: false,
            topicId: 'shop:orders',
            cameFrom: 'shop',
        })
    })

    it('drops the kept topic at the next open', () => {
        openHelp('core:themes')
        closeHelp()
        openHelpPackage('shop')
        expect(help()).toMatchObject({ isOpen: true, packageName: 'shop', topicId: null })
    })
})

describe('useHelpSearchStore', () => {
    it('starts at the first result for each new text', () => {
        search().open()
        search().setSelectedIndex(3)
        search().setQuery('order')
        expect(search()).toMatchObject({ isOpen: true, query: 'order', selectedIndex: 0 })
    })

    it('forgets the text at a close', () => {
        search().toggle()
        search().setQuery('order')
        search().toggle()
        expect(search()).toMatchObject({ isOpen: false, query: '' })
    })
})

describe('at a change of the user', () => {
    let server: TestServer

    beforeAll(async () => {
        server = await startCoreServer()
    })

    afterAll(() => server?.stop())

    it('closes the drawer and the search, and forgets their content', async () => {
        setActiveServer(server.url)
        onTestFinished(() => setActiveServer(null))
        const signIn = (email: string) => currentSession()?.signIn(email, 'TestUser1234!')
        await signIn('user@tinycld.org')
        const owner = currentDb()?.userId
        openHelp('shop:orders')
        search().open()
        search().setQuery('order')

        await signIn('collaborator@tinycld.org')
        expect(currentDb()?.userId).not.toBe(owner)
        expect(help()).toMatchObject({ isOpen: false, topicId: null })
        expect(search()).toMatchObject({ isOpen: false, query: '' })
    })
})
