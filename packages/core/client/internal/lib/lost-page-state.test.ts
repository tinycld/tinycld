import { isOtherPage, lostPageState } from '@tinycld/core/client/internal/lib/lost-page-state'
import { expect, test } from 'vitest'

const params = {}
const inner = { index: 0, routes: [{ key: 'colors-1', name: '[id]' }] }
const app = { key: 'app-1', name: 'a/(app)', params, state: inner }
const connect = { key: 'connect-1', name: 'a/connect' }
const before = { index: 0, routes: [app] }

test('the page lost its inner state with the frame', () => {
    const now = { index: 0, routes: [{ ...app, state: undefined }] }
    expect(lostPageState(before, now)).toBe(before)
})

test('nothing is lost while the inner state is there, also after a "back" to another page', () => {
    expect(lostPageState(before, before)).toBeNull()
    const other = { index: 0, routes: [{ key: 'index-1', name: 'index' }] }
    expect(lostPageState(before, { index: 0, routes: [{ ...app, state: other }] })).toBeNull()
})

test('a page that opened since the error stays', () => {
    const now = { index: 1, routes: [{ ...app, state: undefined }, connect] }
    expect(lostPageState(before, now)).toBeNull()
    const linked = { ...app, state: undefined, params: { screen: 'settings' } }
    expect(lostPageState(before, { index: 0, routes: [linked] })).toBeNull()
})

test('another page is another root route, or the same one with other params', () => {
    const now = { index: 1, routes: [app, connect] }
    expect(isOtherPage(before, now)).toBe(true)
    expect(isOtherPage(now, before)).toBe(true)
    const linked = { ...app, params: { screen: 'settings' } }
    expect(isOtherPage(before, { index: 0, routes: [linked] })).toBe(true)
})

test('the page that lost its inner state is not another page', () => {
    expect(isOtherPage(before, before)).toBe(false)
    expect(isOtherPage(before, { index: 0, routes: [{ ...app, state: undefined }] })).toBe(false)
    // A page behind the one on the screen changes nothing
    expect(isOtherPage(before, { index: 1, routes: [connect, app] })).toBe(false)
})

test('a page with no inner state has nothing to lose', () => {
    const plain = { index: 0, routes: [connect] }
    expect(lostPageState(plain, { index: 0, routes: [{ ...connect }] })).toBeNull()
})
