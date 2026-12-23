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

describe('updateNotice', () => {
    it('offers a restart when a new version is ready, also while the server refuses the old one', () => {
        const notice = { text: 'A new version is ready.', canRestart: true, isSyncRefused: false }
        expect(updateNotice(STAGED, false)).toEqual(notice)
        expect(updateNotice(STAGED, true)).toEqual(notice)
    })

    it('tells the user to wait when the update of the server failed on this device', () => {
        expect(updateNotice(REFUSED_HERE, true)).toEqual({
            text: `${REFUSED_HERE.message} Until then, the app cannot load or save your data.`,
            canRestart: false,
            isSyncRefused: true,
        })
    })

    it('gives the message of the module for a failed update and for an app that is too old', () => {
        for (const reason of ['bad_update', 'update_app'] as const) {
            const state: UpdateState = { status: 'refused', reason, message: 'What to do.' }
            expect(updateNotice(state, false)).toEqual({
                text: 'What to do.',
                canRestart: false,
                isSyncRefused: false,
            })
        }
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

    it('tells that nothing syncs when the server refuses this version and the update is not there', () => {
        const state: UpdateState = { status: 'offline', code: 'E_UPDATES_FETCH', usable: false }
        expect(updateNotice(state, true)).toEqual({
            text: 'The server has another version of the app. Until this device has it, the app cannot load or save your data.',
            canRestart: false,
            isSyncRefused: false,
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
