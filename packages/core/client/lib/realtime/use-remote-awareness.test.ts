// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { useRemoteAwareness } from '@tinycld/core/client/lib/realtime/use-remote-awareness'
import { afterEach, expect, test } from 'vitest'
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness'
import * as Y from 'yjs'

const rooms: Awareness[] = []

afterEach(() => {
    cleanup()
    for (const room of rooms.splice(0)) room.destroy()
})

function makeAwareness() {
    const awareness = new Awareness(new Y.Doc())
    rooms.push(awareness)
    return awareness
}

// Sends the state of `peer` to `local`, as the room does
function send(peer: Awareness, local: Awareness) {
    const update = encodeAwarenessUpdate(peer, [peer.clientID])
    applyAwarenessUpdate(local, update, 'peer')
}

const options = {
    parse: (raw: unknown) => {
        const { name } = raw as { name?: unknown }
        return typeof name === 'string' ? { name } : null
    },
    equals: (a: { name: string }, b: { name: string }) => a.name === b.name,
}

const render = (awareness: Awareness | null) =>
    renderHook(value => useRemoteAwareness(value, options), { initialProps: awareness })

test('gives an empty list for null', () => {
    expect(render(null).result.current).toEqual([])
})

test('shows the state of another client, and removes it', () => {
    const local = makeAwareness()
    const peer = makeAwareness()
    local.setLocalState({ name: 'me' })
    const { result } = render(local)
    expect(result.current).toEqual([])

    act(() => {
        peer.setLocalState({ name: 'Ada' })
        send(peer, local)
    })
    expect(result.current).toEqual([{ clientID: peer.clientID, state: { name: 'Ada' } }])

    act(() => {
        peer.setLocalState(null)
        send(peer, local)
    })
    expect(result.current).toEqual([])
})

test('keeps the same list when nothing that it shows changed', () => {
    const local = makeAwareness()
    const peer = makeAwareness()
    peer.setLocalState({ name: 'Ada', cursor: 1 })
    send(peer, local)
    const { result, rerender } = render(local)
    const first = result.current

    rerender(local)
    expect(result.current).toBe(first)

    act(() => {
        peer.setLocalState({ name: 'Ada', cursor: 2 })
        send(peer, local)
    })
    expect(result.current).toBe(first)
})

test('gives an empty list when the awareness goes', () => {
    const local = makeAwareness()
    const peer = makeAwareness()
    peer.setLocalState({ name: 'Ada' })
    send(peer, local)
    const { result, rerender } = render(local)
    expect(result.current).toHaveLength(1)

    rerender(null)
    expect(result.current).toEqual([])

    rerender(local)
    expect(result.current).toHaveLength(1)
})
