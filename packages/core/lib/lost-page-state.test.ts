import { lostPageState } from '@tinycld/core/lib/lost-page-state'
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

test('a page with no inner state has nothing to lose', () => {
    const plain = { index: 0, routes: [connect] }
    expect(lostPageState(plain, { index: 0, routes: [{ ...connect }] })).toBeNull()
})
