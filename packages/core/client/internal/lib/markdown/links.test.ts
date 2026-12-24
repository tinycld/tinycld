// @vitest-environment happy-dom
import { useHelpStore } from '@tinycld/core/client/internal/lib/help/store'
import {
    linkTarget,
    openLink,
    openLinkOutside,
} from '@tinycld/core/client/internal/lib/markdown/links'
import { openHelpLink } from '@tinycld/core/client/lib/help/open-help'
import { log } from '@tinycld/core/client/lib/logger'
import { router } from 'one'
import { Linking } from 'react-native'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { untilPasses } from '../../../../../../tests/until-passes'

const SERVER = 'https://cloud.example.com'

describe('linkTarget', () => {
    it.each([
        ['/a/shop/1?tab=lines#top', '/a/shop/1?tab=lines#top'],
        ['https://cloud.example.com/a/shop', '/a/shop'],
        ['HTTPS://Cloud.Example.com:443/a/shop?x=1', '/a/shop?x=1'],
        ['https://cloud.example.com', '/'],
        ['https://cloud.example.com?x=1', '/?x=1'],
    ])('opens %j in the app', (href, page) => {
        expect(linkTarget(href, SERVER)).toEqual({ page })
    })

    it.each([
        'https://example.com/a/shop',
        'http://example.com',
        'http://cloud.example.com/a/shop',
        'https://cloud.example.com:8443/a/shop',
        'https://cloud.example.com.example.org/',
        'https://cloud.example.com@example.org/',
        'mailto:sales@example.com',
        'MAILTO:sales@example.com',
    ])('opens %j outside the app', url => {
        expect(linkTarget(url, SERVER)).toEqual({ url })
    })

    // One has no page for a file, and it would keep the token in its state
    it.each([
        ['/api/files/shop/1.pdf', '/api/files/shop/1.pdf'],
        ['https://cloud.example.com/api/files/shop/1.pdf?x=1', '/api/files/shop/1.pdf?x=1'],
        ['/api', '/api'],
        ['/api?x=1', '/api?x=1'],
        ['/a/accept-invite#token=abc', '/a/accept-invite#token=abc'],
        ['https://cloud.example.com/a/shop#x=1&token=abc', '/a/shop#x=1&token=abc'],
        ['https://cloud.example.com#token=abc', '/#token=abc'],
    ])('opens %j of this server outside the app', (href, path) => {
        expect(linkTarget(href, SERVER)).toEqual({ url: SERVER + path })
    })

    it.each([
        '/apidocs',
        '/a/api/files',
        '/a/shop?next=/api/files',
        '/a/shop#token',
        '/a/shop?token=abc',
    ])('opens %j in the app', page => {
        expect(linkTarget(page, SERVER)).toEqual({ page })
        expect(linkTarget(SERVER + page, SERVER)).toEqual({ page })
    })

    it('does not open a file or a token link while the server is not known', () => {
        expect(linkTarget('/api/files/1.pdf', null)).toBeNull()
        expect(linkTarget('/a/accept-invite#token=abc', null)).toBeNull()
        expect(linkTarget('/a/shop', null)).toEqual({ page: '/a/shop' })
    })

    it('opens a link outside when nobody can read its hash', () => {
        // The one of React Native throws for a `%` that is no escape
        vi.stubGlobal(
            'URLSearchParams',
            class {
                constructor() {
                    throw new URIError('URI malformed')
                }
            }
        )
        expect(linkTarget('/a/shop#100%', SERVER)).toEqual({ url: `${SERVER}/a/shop#100%` })
        expect(linkTarget('/a/shop', SERVER)).toEqual({ page: '/a/shop' })
    })

    it('opens each web address outside while the server is not known', () => {
        expect(linkTarget(SERVER, null)).toEqual({ url: SERVER })
    })

    // The parser puts a slash before each address with no scheme that it knows, so these have both forms
    it.each([
        'javascript:alert(1)',
        'JavaScript:alert(1)',
        'java\tscript:alert(1)',
        '/java\nscript:alert(1)',
        '/java script:alert(1)',
        '/ javascript:alert(1)',
        '/\u0001javascript:alert(1)',
        '/java%20script:alert(1)',
        'data:text/html,<script>alert(1)</script>',
        'vbscript:x',
        'file:///etc/passwd',
        'tel:123',
        'tinycld://a/setup',
        '/x-app:open',
        'https:example.com',
        'https://',
        'help://core',
    ])('does not open %j', href => {
        expect(linkTarget(href, SERVER)).toBeNull()
    })

    it.each([
        '//example.org',
        '/\\example.org',
        '/\t/example.org',
        // The parser makes `/ //example.org` of `[x](< //example.org>)`
        '/ //example.org',
        '/ /example.org',
        '/ /\\example.org',
        '/  https://example.org',
        ' //example.org',
        ' /\\example.org',
        '  https://example.org',
        'https://cloud.example.com//example.org',
        '/#section',
    ])('does not open %j, which names no page', href => {
        expect(linkTarget(href, SERVER)).toBeNull()
    })
})

describe('openHelpLink', () => {
    it('opens the topic of a help link', () => {
        expect(openHelpLink('help://shop:orders')).toBe(true)
        expect(useHelpStore.getState()).toMatchObject({ isOpen: true, topicId: 'shop:orders' })
    })

    it.each([
        'help://shop',
        'help://',
        'https://example.com',
        'shop:orders',
    ])('leaves %j to the caller', href => {
        expect(openHelpLink(href)).toBe(false)
        expect(useHelpStore.getState().isOpen).toBe(false)
    })
})

describe('openLink', () => {
    const opened = {
        page: vi.spyOn(router, 'push'),
        outside: vi.spyOn(Linking, 'openURL'),
        debug: vi.spyOn(log, 'debug'),
        info: vi.spyOn(log, 'info'),
    }
    beforeEach(() => {
        opened.page.mockImplementation(() => {})
        opened.outside.mockResolvedValue(undefined)
        opened.debug.mockImplementation(() => {})
        opened.info.mockImplementation(() => {})
    })
    const expectNothing = () => {
        expect(opened.page).not.toHaveBeenCalled()
        expect(opened.outside).not.toHaveBeenCalled()
        expect(useHelpStore.getState().isOpen).toBe(false)
    }

    it('opens a page, an address outside and a topic', () => {
        openLink(`${window.location.origin}/a/shop`)
        expect(opened.page).toHaveBeenCalledExactlyOnceWith('/a/shop')
        openLink('mailto:sales@example.com')
        expect(opened.outside).toHaveBeenCalledExactlyOnceWith('mailto:sales@example.com')
        openLink('help://shop:orders')
        expect(useHelpStore.getState().topicId).toBe('shop:orders')
    })

    it('does nothing after a handler that returns true', () => {
        const onLinkPress = vi.fn(() => true)
        openLink('https://example.com', onLinkPress)
        expect(onLinkPress).toHaveBeenCalledExactlyOnceWith('https://example.com')
        expectNothing()
    })

    it('goes on after a handler that returns nothing', () => {
        openLink('https://example.com', () => undefined)
        expect(opened.outside).toHaveBeenCalledExactlyOnceWith('https://example.com')
    })

    it('does nothing for another scheme, and the log does not have the address', () => {
        openLink('JavaScript:alert(1)')
        expectNothing()
        expect(opened.debug).toHaveBeenCalledOnce()
        expect(JSON.stringify(opened.debug.mock.calls)).not.toMatch(/script|alert/i)
    })

    it.each([
        ['https://example.com/x', 'https://example.com/x'],
        ['mailto:sales@example.com', 'mailto:sales@example.com'],
        ['/a/shop?x=1', `${window.location.origin}/a/shop?x=1`],
        [`${window.location.origin}/a/shop`, `${window.location.origin}/a/shop`],
    ])('opens %j outside for a text that must not move the user', (href, url) => {
        openLink(href, openLinkOutside)
        expect(opened.outside).toHaveBeenCalledExactlyOnceWith(url)
        expect(opened.page).not.toHaveBeenCalled()
    })

    it.each([
        'help://shop:orders',
        'javascript:alert(1)',
        '/#top',
    ])('does nothing for %j of such a text', href => {
        openLink(href, openLinkOutside)
        expectNothing()
    })

    it('logs that no app opened the address, without the address', async () => {
        opened.outside.mockRejectedValue(new Error('Unable to open URL: mailto:a@example.com'))
        openLink('mailto:a@example.com')
        await untilPasses(() => expect(opened.info).toHaveBeenCalledOnce())
        expect(JSON.stringify(opened.info.mock.calls)).not.toContain('example.com')
    })
})

afterEach(() => {
    useHelpStore.setState({ isOpen: false, topicId: null })
    vi.clearAllMocks()
    vi.unstubAllGlobals()
})
