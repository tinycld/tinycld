// @vitest-environment happy-dom
import {
    makeMessage,
    type RawEditorMessage,
} from '@tinycld/core/client/lib/editor/message-bus/types'
import type { TriggerItem } from '@tinycld/core/client/lib/editor/rich/triggers'
import { describe, expect, test, vi } from 'vitest'
import { createTriggerBridgeRender } from './trigger-render-bridge'

const ADA: TriggerItem = { id: 'u1', label: 'Ada Lovelace', secondary: 'ada@example.com' }
const GRACE: TriggerItem = { id: 'u2', label: 'Grace Hopper' }

function open(changes: object = {}) {
    const posted: object[] = []
    const command = vi.fn()
    const exitSuggestion = vi.fn()
    const listeners = new Set<(message: RawEditorMessage) => void>()
    const handlers = createTriggerBridgeRender(
        { id: 'recipes-mention' },
        {
            post: message => posted.push(message),
            listen: listener => {
                listeners.add(listener)
                return () => listeners.delete(listener)
            },
            newRequestId: id => `${id}-1`,
            exitSuggestion,
            editorInstanceId: 'rich-1',
        }
    )()
    const clientRect = () => ({ top: 100, left: 40, width: 2, height: 18 })
    const props = { items: [ADA, GRACE], query: '', command, clientRect, editor: { view: {} } }
    handlers.onStart?.({ ...props, ...changes } as never)
    const answer = (
        payload: object,
        requestId = 'recipes-mention-1',
        namespace = 'ui' as const
    ) => {
        const message = makeMessage(namespace, 'popover-result', payload, requestId)
        for (const listener of listeners) listener(message)
    }
    const press = (key: string) =>
        handlers.onKeyDown?.({ event: { key, preventDefault: () => {} } } as never)
    return { posted, command, exitSuggestion, handlers, props, answer, press, listeners }
}

const contents = (items: TriggerItem[], query: string, selectedIndex: number) => ({
    payload: { payload: { items, query, selectedIndex }, editorInstanceId: 'rich-1' },
})

test('the list opens at the place of the trigger', () => {
    const { posted } = open()
    expect(posted).toEqual([
        makeMessage(
            'ui',
            'show-popover',
            {
                kind: 'trigger:recipes-mention',
                rect: { top: 100, left: 40, width: 2, height: 18, scrollX: 0, scrollY: 0 },
                ...contents([ADA, GRACE], '', 0).payload,
            },
            'recipes-mention-1'
        ),
    ])
})

test('with no place there is no list, and the keys stay with the text', () => {
    const { posted, press } = open({ clientRect: () => null })
    expect(press('Enter')).toBe(false)
    expect(posted).toEqual([])
})

test('the active row stays while the name gets longer, and is never below the list', () => {
    const { posted, handlers, props, press } = open()
    press('ArrowDown')
    expect(posted.at(-1)).toMatchObject(contents([ADA, GRACE], '', 1))
    handlers.onUpdate?.({ ...props, items: [ADA], query: 'ada' } as never)
    expect(posted.at(-1)).toMatchObject(contents([ADA], 'ada', 0))
})

test('the arrow keys go around, and Enter takes the active row', () => {
    const { posted, press, command } = open()
    press('ArrowUp')
    expect(posted.at(-1)).toMatchObject(contents([ADA, GRACE], '', 1))
    expect(press('Enter')).toBe(true)
    expect(command).toHaveBeenCalledWith(GRACE)
})

describe('the answer of the host', () => {
    test('a press on a row inserts it', () => {
        const { command, answer } = open()
        answer({ action: 'select', payload: { itemId: 'u2' } })
        expect(command).toHaveBeenCalledWith(GRACE)
    })

    test.each([
        ['of another list', { action: 'select', payload: { itemId: 'u2' } }, 'other'],
        ['with an id that is not in the list', { action: 'select', payload: { itemId: 'x' } }],
        ['with no row', { action: 'select' }],
    ])('%s does nothing', (_name, payload, requestId?: string) => {
        const { command, exitSuggestion, answer } = open()
        answer(payload, requestId)
        expect(command).not.toHaveBeenCalled()
        expect(exitSuggestion).not.toHaveBeenCalled()
    })

    test('a dismiss ends the trigger', () => {
        const { exitSuggestion, answer } = open()
        answer({ action: 'dismiss' })
        expect(exitSuggestion).toHaveBeenCalledOnce()
    })
})

test('at its end, the list closes on the host and listens no more', () => {
    const { posted, handlers, props, listeners } = open()
    handlers.onExit?.(props as never)
    expect(posted.at(-1)).toMatchObject({ type: 'popover-exited', requestId: 'recipes-mention-1' })
    expect(listeners.size).toBe(0)
    handlers.onStart?.(props as never)
    expect(posted.at(-1)).toMatchObject({ type: 'show-popover' })
})
