import { expect, test, vi } from 'vitest'

// Core makes the document and the awareness, and `@ferrobase/client/yjs` works on them. With two copies of a module,
// one side does not know the types of the other, and changes are lost with no error.
const removed = vi.hoisted(() => vi.fn())

// The mock stands for the one file that this test loads: a client with another copy does not get it
vi.mock('y-protocols/awareness', async importOriginal => {
    const original = await importOriginal<typeof import('y-protocols/awareness')>()
    removed.mockImplementation(original.removeAwarenessStates)
    return { ...original, removeAwarenessStates: removed }
})

// Nothing answers: the document stays in the client
const silentSocket = () =>
    ({ addEventListener() {}, send() {}, close() {} }) as unknown as WebSocket

test('`@ferrobase/client/yjs` and core load one `yjs` and one `y-protocols`', async () => {
    const error = vi.spyOn(console, 'error')
    const Y = await import('yjs')
    const { Awareness } = await import('y-protocols/awareness')
    const { connect } = await import('@ferrobase/client')
    const { openDocument } = await import('@ferrobase/client/yjs')

    const connection = connect({
        url: 'ws://127.0.0.1:9/api/_rt',
        auth: async () => null,
        webSocketFactory: silentSocket,
    })
    const doc = new Y.Doc()
    const awareness = new Awareness(doc)
    const provider = openDocument(connection, '01J00000000000000000000D01', doc, { awareness })
    provider.close()
    connection.close()
    awareness.destroy()

    expect(removed).toHaveBeenCalledWith(awareness, [], provider)
    // Yjs writes this when its module runs a second time, also as its other build
    expect(error).not.toHaveBeenCalledWith(expect.stringContaining('already imported'))
})
