import { expect, type Page } from '@playwright/test'

/** What the server says about a write that it refuses. A code alone gets a text for a developer. */
interface Refusal {
    code: string
    message?: string
    /** The field at fault. */
    field?: string
    /** The code of the hook that refused, for the code `rejected`. */
    reason?: string
}

interface Held {
    accept: () => void
    refuse: (refusal: Refusal) => void
    answer: (value: unknown) => void
    loseAnswer: () => void
}

/** As the client ends a write that got no answer in its wait of a minute. The text is for a developer. */
const NO_ANSWER: Refusal = {
    code: 'unknown_outcome',
    message:
        'The server did not answer before the write timed out; the write may or may not be stored',
}

/**
 * Holds each write of the page until `refuse` or `accept` answers it, for a refusal that no user can cause from the
 * screen, or for what a user does before the answer comes. Call it before the page loads the app.
 *
 * `call` is the name of a function of the server that writes: its calls are held too.
 */
export async function holdWrites(page: Page, { call }: { call?: string } = {}) {
    const held: Held[] = []
    let isHolding = false
    let count = 0
    await page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        /** The writes whose answer the page must not get. */
        const lost = new Set<string>()
        const refuseWrite = (t: string, id: string, refusal: Refusal) => {
            // As the server refuses a write. An `error` frame has no field.
            const error = { message: 'text of the server', ...refusal }
            socket.send(JSON.stringify({ t, id, ok: false, error }))
        }
        server.onMessage(message => {
            // Without a lost answer there is nothing to read, and a frame can be large
            const { t, id, ok } = lost.size > 0 ? JSON.parse(String(message)) : {}
            if ((t !== 'writeResult' && t !== 'callResult') || !lost.delete(id)) {
                socket.send(message)
            } else if (ok) refuseWrite(t, id, NO_ANSWER)
            // A test that loses the answer of a save needs a save
            else throw new Error(`the server refused the write: ${message}`)
        })
        socket.onMessage(message => {
            const { t, id, name } = JSON.parse(String(message))
            const isWrite = t === 'write' || (t === 'call' && name === call)
            if (!isHolding || !isWrite) {
                server.send(message)
                return
            }
            count += 1
            held.push({
                accept: () => server.send(message),
                refuse: refusal => refuseWrite(`${t}Result`, id, refusal),
                answer: value =>
                    socket.send(JSON.stringify({ t: `${t}Result`, id, ok: true, value })),
                loseAnswer: () => {
                    lost.add(id)
                    server.send(message)
                },
            })
        })
    })
    const arrived = () => expect.poll(() => held.length).toBe(1)
    return {
        start: () => {
            isHolding = true
        },
        /** The next writes go to the server again. */
        stop: () => {
            isHolding = false
        },
        /** Waits until the page sent a write. */
        arrived,
        /** How many writes the page sent since `start`, also those with an answer. */
        count: () => count,
        async refuse(refusal: string | Refusal) {
            await arrived()
            held.pop()?.refuse(typeof refusal === 'string' ? { code: refusal } : refusal)
        },
        /** For a held call: the page gets `value`, and the call does not get to the server. */
        async answer(value: unknown) {
            await arrived()
            held.pop()?.answer(value)
        },
        /** Sends the write to the server. */
        async accept() {
            await arrived()
            held.pop()?.accept()
        },
        /** The server saves the write, and the page learns only that no answer came. */
        async loseAnswer() {
            await arrived()
            held.pop()?.loseAnswer()
        },
        /** The write does not get to the server, and the page learns only that no answer came. */
        async loseWrite() {
            await arrived()
            held.pop()?.refuse(NO_ANSWER)
        },
    }
}

/**
 * The operations of each write that the server accepted, as JSON, in the order of its answers. A load of the page closes
 * the connection, and the server then drops the writes that it did not do yet: wait for them here first. Call it before
 * the page loads the app.
 */
export function watchSaves(page: Page): string[] {
    const sent = new Map<string, string>()
    const saves: string[] = []
    page.on('websocket', socket => {
        socket.on('framesent', ({ payload }) => {
            const { t, id, ops } = JSON.parse(String(payload))
            if (t === 'write') sent.set(id, JSON.stringify(ops))
        })
        socket.on('framereceived', ({ payload }) => {
            const { t, id, ok } = JSON.parse(String(payload))
            const write = sent.get(id)
            if (t === 'writeResult' && ok && write) saves.push(write)
        })
    })
    return saves
}

/** How many writes of `watchSaves` delete a row. */
export const deletesIn = (saves: string[]) =>
    saves.filter(save => save.includes('"op":"delete"')).length

/** The answers of the server to the calls of its functions, as JSON, in their order. Call it before the page loads the app. */
export function watchCallAnswers(page: Page): string[] {
    const answers: string[] = []
    page.on('websocket', socket => {
        socket.on('framereceived', ({ payload }) => {
            const text = String(payload)
            if (JSON.parse(text).t === 'callResult') answers.push(text)
        })
    })
    return answers
}
