import type { UpdateState } from '@ferrobase/client/updates'
import { connectionBeside, updateNotice } from '@tinycld/core/client/internal/lib/update-notice'
import { describe, expect, it } from 'vitest'

const REFUSED_HERE: UpdateState = {
    status: 'refused',
    reason: 'bad_update',
    message: 'This update failed on this device. Wait until the server withdraws it.',
    stale: true,
}
const STAGED: UpdateState = { status: 'staged', updateId: 'b' }
const PLAIN = { action: null, canClose: false, isSyncRefused: false }

describe('updateNotice', () => {
    it('offers a restart when a new version is ready', () => {
        const notice = { ...PLAIN, text: 'A new version is ready.', action: 'restart' }
        expect(updateNotice(STAGED, false)).toEqual(notice)
        expect(updateNotice(STAGED, true)).toEqual({
            ...notice,
            text: 'A new version is ready. Until you restart, the app cannot load or save your data.',
        })
    })

    it('tells the user to wait when the update of the server failed on this device', () => {
        expect(updateNotice(REFUSED_HERE, true)).toEqual({
            ...PLAIN,
            text: `${REFUSED_HERE.message} Until then, the app cannot load or save your data.`,
            isSyncRefused: true,
        })
    })

    it.each([
        'bad_update',
        'update_app',
    ] as const)('gives the message of the module for %s, which the user can close while the app works', reason => {
        const state: UpdateState = { status: 'refused', reason, message: 'What to do.' }
        const notice = { ...PLAIN, text: 'What to do.', canClose: true }
        expect(updateNotice(state, false)).toEqual(notice)
        expect(updateNotice(state, false, { closedReason: reason })).toBeNull()
        expect(updateNotice(state, false, { closedReason: 'another' })).toEqual(notice)
        expect(updateNotice(state, true, { closedReason: reason })).toEqual({
            ...PLAIN,
            text: 'What to do. Until then, the app cannot load or save your data.',
        })
    })

    it.each<UpdateState>([
        { status: 'refused', reason: 'no_update', message: 'No app for this device.' },
        { status: 'refused', reason: 'server_error', message: 'Not valid.' },
        { status: 'offline', code: 'E_UPDATES_GATE', usable: false },
        { status: 'offline', code: 'E_UPDATES_BAD_UPDATE', usable: true },
        { status: 'current', updateId: 'a' },
        { status: 'disabled' },
        { status: 'no-server' },
    ])('says nothing while the app works: %j', state => {
        expect(updateNotice(state, false)).toBeNull()
    })

    const GETS_VERSION = {
        ...PLAIN,
        text: 'The server has another version of the app. Until this device has it, the app cannot load or save your data.',
    }

    it('has no button while the first check runs', () => {
        const state: UpdateState = { status: 'offline', code: 'E_UPDATES_GATE', usable: false }
        expect(updateNotice(state, true)).toEqual(GETS_VERSION)
    })

    // The state is still the one from before the refusal
    it.each<UpdateState>([
        { status: 'current', updateId: 'a' },
        { status: 'offline', code: 'E_UPDATES_FETCH', usable: true },
        { status: 'refused', reason: 'no_update', message: 'No app for this device.' },
    ])('has no button while the first check after a refusal runs: %j', state => {
        expect(updateNotice(state, true, { isFirstCheck: true })).toEqual(GETS_VERSION)
        expect(updateNotice(state, false, { isFirstCheck: true })).toBeNull()
    })

    it('keeps the message of a failed update while a check runs', () => {
        const notice = updateNotice(REFUSED_HERE, true)
        expect(updateNotice(REFUSED_HERE, true, { isFirstCheck: true })).toEqual(notice)
    })

    it('says that the new version did not arrive, and lets the user try again', () => {
        const state: UpdateState = { status: 'offline', code: 'E_UPDATES_FETCH', usable: false }
        expect(updateNotice(state, true)).toEqual({
            ...PLAIN,
            text: 'The app did not get the version that the server needs. Until it has that version, the app cannot load or save your data.',
            action: 'try-again',
        })
    })

    it('names no other version when the server refuses the one that it names', () => {
        expect(updateNotice({ status: 'current', updateId: 'a' }, true)).toEqual({
            ...PLAIN,
            text: 'The server does not accept this app at the moment. Until it does, the app cannot load or save your data.',
            action: 'try-again',
        })
    })

    it('says nothing on the web and in a debug app', () => {
        expect(updateNotice(null, true)).toBeNull()
        expect(updateNotice({ status: 'disabled' }, true)).toBeNull()
    })
})

describe('connectionBeside', () => {
    it('does not call a server unreachable that refused the version of this device', () => {
        const notice = updateNotice(REFUSED_HERE, true)
        expect(connectionBeside('unreachable', notice)).toBe('hidden')
        expect(connectionBeside('reconnecting', notice)).toBe('hidden')
        expect(connectionBeside('offline', notice)).toBe('offline')
    })

    it('changes nothing beside another notice or none', () => {
        expect(connectionBeside('unreachable', updateNotice(STAGED, false))).toBe('unreachable')
        expect(connectionBeside('reconnecting', null)).toBe('reconnecting')
    })
})
