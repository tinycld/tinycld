import type { OperatorSetting } from '@ferrobase/client/operator'
import {
    createUpdateSave,
    type UpdateSaveInput,
} from '@tinycld/core/client/internal/lib/operator/update-save'
import { updateSettingsOf } from '@tinycld/core/client/internal/lib/operator/update-window'
import { describe, expect, test } from 'vitest'

const AUTO = 'upgrades.auto'
const WINDOW = 'upgrades.window'
const ZONE = 'upgrades.timeZone'
const BOTH = { end: '06:00', timeZone: 'Europe/Paris' }

/** A server with the updates on. `fails` gives the write that fails, and whether the server has its value. */
function serverWith(stored: Record<string, string> = {}) {
    const held: Record<string, string> = {
        [AUTO]: 'on',
        [WINDOW]: '03:00-05:00',
        [ZONE]: 'Europe/London',
        ...stored,
    }
    const writes: string[] = []
    const state = {
        held,
        writes,
        isReadable: true,
        fails: undefined as { write: string; isLost?: boolean } | undefined,
    }
    const entry = (key: string): OperatorSetting => ({
        ...{ key, value: held[key] ?? '', secret: false, set: true, source: 'database' as const },
        ...{ writable: true, lock: null, stored: null, pending: false, appliesAt: 'now' as const },
    })
    const server = {
        read: async () => {
            if (!state.isReadable) throw new Error('no answer to the read')
            return updateSettingsOf(Object.keys(held).map(entry))
        },
        check: async () => {},
        write: async ({ key, value }: { key: string; value: string }) => {
            const name = `${key}=${value}`
            const isFailure = state.fails?.write === name
            if (!isFailure || state.fails?.isLost) held[key] = value
            if (isFailure) throw new Error('the write failed')
            writes.push(name)
        },
    }
    const saveOf = (input: Partial<UpdateSaveInput>) =>
        createUpdateSave(server, {
            ...{ changes: {}, leftBefore: undefined, shownAuto: true, deviceZone: 'Europe/Berlin' },
            ...input,
        })
    return { state, saveOf }
}

describe('a save of the automatic updates', () => {
    test('has the updates off while it writes the window and the zone', async () => {
        const { state, saveOf } = serverWith()
        await saveOf({ changes: BOTH }).run()
        expect(state.writes).toEqual([
            `${AUTO}=off`,
            `${WINDOW}=03:00-06:00`,
            `${ZONE}=Europe/Paris`,
            `${AUTO}=on`,
        ])
    })

    test('writes the rest in a second run, and turns the updates on again', async () => {
        const { state, saveOf } = serverWith()
        state.fails = { write: `${WINDOW}=03:00-06:00` }
        const save = saveOf({ changes: BOTH })
        await expect(save.run()).rejects.toThrow('the write failed')
        state.fails = undefined
        state.writes.length = 0
        await save.run()
        expect(state.writes).toEqual([
            `${WINDOW}=03:00-06:00`,
            `${ZONE}=Europe/Paris`,
            `${AUTO}=on`,
        ])
    })

    test('says that a failed last write left the updates off, and the next save turns them on', async () => {
        const { state, saveOf } = serverWith()
        state.fails = { write: `${AUTO}=on` }
        const save = saveOf({ changes: BOTH })
        await expect(save.run()).rejects.toThrow('the write failed')
        expect(await save.leftOff()).toBe('off')
        state.fails = undefined
        await saveOf({ leftBefore: 'off' }).run()
        expect(state.held[AUTO]).toBe('on')
    })

    test('does not say it when only the answer of the last write is lost', async () => {
        const { state, saveOf } = serverWith()
        state.fails = { write: `${AUTO}=on`, isLost: true }
        const save = saveOf({ changes: BOTH })
        await expect(save.run()).rejects.toThrow('the write failed')
        expect(await save.leftOff()).toBeUndefined()
    })

    test('says it when the answer of the first write is lost', async () => {
        const { state, saveOf } = serverWith()
        state.fails = { write: `${AUTO}=off`, isLost: true }
        const save = saveOf({ changes: BOTH })
        await expect(save.run()).rejects.toThrow('the write failed')
        expect(await save.leftOff()).toBe('off')
    })

    test('does not know it while the server does not answer', async () => {
        const { state, saveOf } = serverWith()
        state.fails = { write: `${ZONE}=Europe/Paris` }
        const save = saveOf({ changes: BOTH })
        await expect(save.run()).rejects.toThrow('the write failed')
        state.isReadable = false
        expect(await save.leftOff()).toBe('unknown')
        // The next save fails at its first read, and the state stays not known
        const next = saveOf({ leftBefore: 'unknown' })
        await expect(next.run()).rejects.toThrow('no answer to the read')
        expect(await next.leftOff()).toBe('unknown')
    })

    test('keeps the state when the user turns the updates off and the server still does not answer', async () => {
        const { state, saveOf } = serverWith()
        state.isReadable = false
        const save = saveOf({ leftBefore: 'unknown', shownAuto: false })
        await expect(save.run()).rejects.toThrow('no answer to the read')
        expect(await save.leftOff()).toBe('unknown')
    })

    test('turns the updates off after a failure, also when another device turned them on', async () => {
        const { state, saveOf } = serverWith({ [AUTO]: 'on' })
        await saveOf({ leftBefore: 'off', shownAuto: false }).run()
        expect(state.writes).toEqual([`${AUTO}=off`])
    })

    test('keeps the updates as another owner set them when the user changed only the window', async () => {
        const { state, saveOf } = serverWith({ [AUTO]: 'off' })
        await saveOf({ changes: { end: '06:00' } }).run()
        expect(state.writes).toEqual([`${WINDOW}=03:00-06:00`])
    })

    test('says nothing when the user turned the updates off', async () => {
        const { state, saveOf } = serverWith()
        state.fails = { write: `${WINDOW}=03:00-06:00` }
        const save = saveOf({ changes: { auto: false, end: '06:00' }, shownAuto: false })
        await expect(save.run()).rejects.toThrow('the write failed')
        expect(await save.leftOff()).toBeUndefined()
    })
})
