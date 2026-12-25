import { createDevicePermission } from '@tinycld/core/client/internal/lib/notify/device-permission'
import { beforeEach, expect, test, vi } from 'vitest'

interface Answer {
    status: 'undetermined' | 'granted' | 'denied'
    granted: boolean
    canAskAgain: boolean
}
const UNDECIDED: Answer = { status: 'undetermined', granted: false, canAskAgain: true }
const GRANTED: Answer = { status: 'granted', granted: true, canAskAgain: false }
const DENIED: Answer = { status: 'denied', granted: false, canAskAgain: false }

let state: Answer
let answerOfUser: Answer
let calls: string[]
const notifications = {
    getPermissions: async () => state,
    requestPermissions: vi.fn(async () => {
        calls.push('dialog')
        state = answerOfUser
        return state
    }),
    setChannel: async (id: string) => {
        calls.push(`channel ${id}`)
        return null
    },
}

beforeEach(() => {
    state = UNDECIDED
    answerOfUser = GRANTED
    calls = []
    notifications.requestPermissions.mockClear()
})

test('a look at the state asks nothing', async () => {
    const permission = createDevicePermission(notifications)
    expect(await permission.refresh()).toBe('ask')
    expect(permission.useStore.getState().state).toBe('ask')
    expect(calls).toEqual([])
})

test('the channel is there before the dialog, and two calls at one time ask one time', async () => {
    const permission = createDevicePermission(notifications)
    expect(await Promise.all([permission.ask(), permission.ask()])).toEqual([true, true])
    expect(calls).toEqual(['channel default', 'dialog'])
    expect(permission.useStore.getState().state).toBe('on')
})

test.each([
    ['iOS', DENIED],
    // Android would show its dialog one more time
    ['Android', { ...DENIED, canAskAgain: true }],
])('a refusal is final: %s', async (_name, refusal) => {
    answerOfUser = refusal
    const permission = createDevicePermission(notifications)
    expect(await permission.ask()).toBe(false)
    expect(await permission.ask()).toBe(false)
    expect(notifications.requestPermissions).toHaveBeenCalledOnce()
    expect(permission.useStore.getState().state).toBe('blocked')
    // The user changed it in the settings of the phone
    state = GRANTED
    expect(await permission.refresh()).toBe('on')
})

// Below Android 13 there is no dialog, and One says "undetermined" for notifications that the user turned off
test('a phone with no dialog leads to its settings', async () => {
    state = { ...UNDECIDED, canAskAgain: false }
    const permission = createDevicePermission(notifications)
    expect(await permission.ask()).toBe(false)
    expect(permission.useStore.getState().state).toBe('blocked')
    expect(notifications.requestPermissions).not.toHaveBeenCalled()
})
