// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { useFileUploads } from '@tinycld/core/client/internal/lib/forms/file-uploads-store'
import { forgetSaves } from '@tinycld/core/client/internal/lib/forms/record-saves'
import {
    orderDefinition,
    orderFormHost,
} from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAutoPatch } from './use-auto-patch'
import { useEditFromChoices } from './use-form-edit'

// What a form that saves itself has not stored yet must survive a closed tab: the browser asks first.

const DELAY = 300
const orderForm = { id: 'o1', definition: orderDefinition }
const orders = { forms: [orderForm], defaultForm: orderForm, isReady: true }

beforeEach(() => {
    vi.useFakeTimers()
})
afterEach(() => {
    forgetSaves()
    useFileUploads.setState(useFileUploads.getInitialState(), true)
    vi.useRealTimers()
})

function start() {
    const saves: (() => void)[] = []
    const screen = renderHook(() => {
        const edit = useEditFromChoices(
            orders,
            orderFormHost,
            { id: 'w1', name: 'N', form: 'o1', fields: {} },
            { today: '2026-01-10', userId: 'me' },
            {},
            { lines: { rows: [], positions: {} } }
        )
        useAutoPatch(edit, () => new Promise<void>(resolve => saves.push(resolve)), DELAY)
        return edit
    })
    const type = (name: string) =>
        act(() => screen.result.current.form.setValue('name', name, { shouldDirty: true }))
    return { screen, saves, type }
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

/** True when the browser would ask before a reload or a closed tab. */
function asksBeforeUnload() {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
}

describe('a form that saves itself, and a closed tab', () => {
    it('asks while a change waits and while it is saved, also after the screen closed', async () => {
        const { screen, saves, type } = start()
        expect(asksBeforeUnload()).toBe(false)
        type('one')
        expect(asksBeforeUnload()).toBe(true)
        await wait(DELAY)
        expect(saves).toHaveLength(1)
        await act(async () => screen.unmount())
        expect(asksBeforeUnload()).toBe(true)
        await act(async () => saves[0]?.())
        expect(asksBeforeUnload()).toBe(false)
    })

    it('asks while a file of a record is uploaded', () => {
        useFileUploads.getState().start('a', {
            phase: 'uploading',
            part: 0,
            cancel: () => {},
            picked: [],
            sent: new Map(),
        })
        expect(asksBeforeUnload()).toBe(true)
        useFileUploads.getState().end('a')
        expect(asksBeforeUnload()).toBe(false)
    })

    it('sends at once when the user leaves the page or the app', async () => {
        const { saves, type } = start()
        type('one')
        await act(async () => {
            window.dispatchEvent(new Event('pagehide'))
        })
        expect(saves).toHaveLength(1)
    })
})
