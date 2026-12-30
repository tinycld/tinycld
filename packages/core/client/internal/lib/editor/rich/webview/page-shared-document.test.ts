// @vitest-environment happy-dom
//
// The page has a client id of its own, which each reader sees in the edits. So a state can come for it from another.
import { makeMessage } from '@tinycld/core/client/lib/editor/message-bus/types'
import {
    AWARENESS_LEAVE,
    AWARENESS_PEERS,
    encodeUpdate,
} from '@tinycld/core/client/lib/editor/rich/webview/protocol'
import { afterEach, expect, test } from 'vitest'
import { Awareness, encodeAwarenessUpdate } from 'y-protocols/awareness'
import * as Y from 'yjs'
import { createPageSharedDocument, type PageSharedDocument } from './page-shared-document'

const USER = { id: 'u-ann', name: 'Ann', color: '#305500' }
const BEA = { id: 'u-bea', name: 'Bea', color: '#550030' }
const FORGED = { user: { ...BEA, name: 'Forged' }, cursor: 'forged' }

const closers: Array<() => void> = []

afterEach(() => {
    for (const close of closers.splice(0)) close()
})

function makePage(peers?: string) {
    const page = createPageSharedDocument(
        {
            is: 'shared',
            field: 'prosemirror',
            state: encodeUpdate(Y.encodeStateAsUpdate(new Y.Doc())),
            user: USER,
            ...(peers ? { peers } : {}),
        },
        () => {}
    )
    closers.push(() => page.destroy())
    return page
}

/** One frame with a state for each client id, with a later clock than a new page has. */
function frameOf(states: [number, Record<string, unknown>][]) {
    const all = new Awareness(new Y.Doc())
    for (const [client, state] of states) {
        all.states.set(client, state)
        all.meta.set(client, { clock: 100, lastUpdated: 0 })
    }
    const update = encodeUpdate(
        encodeAwarenessUpdate(
            all,
            states.map(([client]) => client)
        )
    )
    all.destroy()
    return update
}

function awarenessOf(page: PageSharedDocument) {
    const { awareness } = page.collab
    if (!awareness) throw new Error('The page has no awareness')
    return awareness
}

const peersMessage = (update: string) => makeMessage('awareness', AWARENESS_PEERS, { update })

test('a state for the id of the page does not become its own', () => {
    const page = makePage()
    const awareness = awarenessOf(page)
    const own = awareness.getLocalState()

    page.receive(peersMessage(frameOf([[awareness.clientID, FORGED]])))

    expect(awareness.getLocalState()).toEqual(own)
})

test('the other states of the same frame are taken', () => {
    const page = makePage()
    const awareness = awarenessOf(page)
    const own = awareness.getLocalState()
    const other = awareness.clientID + 1

    page.receive(
        peersMessage(
            frameOf([
                [awareness.clientID, FORGED],
                [other, { user: BEA }],
            ])
        )
    )

    expect(awareness.getLocalState()).toEqual(own)
    expect(awareness.getStates().get(other)).toEqual({ user: BEA })
})

test('a leave of the id of the page does not remove its state', () => {
    const page = makePage()
    const awareness = awarenessOf(page)
    const own = awareness.getLocalState()

    page.receive(makeMessage('awareness', AWARENESS_LEAVE, { clientIDs: [awareness.clientID] }))

    expect(awareness.getLocalState()).toEqual(own)
})
