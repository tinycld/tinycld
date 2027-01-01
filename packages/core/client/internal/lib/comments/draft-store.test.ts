import {
    replyKey,
    sendDraft,
    useCommentDraftStore,
    watchSent,
} from '@tinycld/core/client/internal/lib/comments/draft-store'
import { beforeEach, expect, test, vi } from 'vitest'

const KEY = replyKey('a')
const draft = (key = KEY) => useCommentDraftStore.getState().drafts[key]
const { start, write, drop } = useCommentDraftStore.getState()

beforeEach(() => useCommentDraftStore.setState(useCommentDraftStore.getInitialState()))

/** A save that waits for its answer. */
function heldSave() {
    const answer = Promise.withResolvers<void>()
    return { save: vi.fn(() => answer.promise), ...answer }
}

test('a draft is locked during its save, and only a listener of now hears of the end', async () => {
    const { save, resolve } = heldSave()
    const [left, now] = [vi.fn(), vi.fn()]
    write(KEY, 'Hello')
    const { record } = draft()
    const stopLeft = watchSent(KEY, left)
    const sent = sendDraft(KEY, save, vi.fn())
    expect(draft()).toMatchObject({ body: 'Hello', isSending: true })
    // The field goes away and comes back, and the user presses again
    stopLeft()
    const stopNow = watchSent(KEY, now)
    await sendDraft(KEY, save, vi.fn())
    expect(save.mock.calls).toEqual([[{ body: 'Hello', record }]])

    resolve()
    await sent
    expect(draft()).toBeUndefined()
    expect([left, now].map(({ mock }) => mock.calls.length)).toEqual([0, 1])
    stopNow()
})

test('after a failure the text and its record stay for the next try', async () => {
    const { save, reject } = heldSave()
    const [onSent, onError] = [vi.fn(), vi.fn()]
    write(KEY, 'Hello')
    const { record } = draft()
    const stop = watchSent(KEY, onSent)
    const sent = sendDraft(KEY, save, onError)
    reject(new Error('refused'))
    await sent
    expect(draft()).toEqual({
        body: 'Hello',
        record,
        wantsFocus: false,
        isSending: false,
        original: '',
    })
    expect(onError).toHaveBeenCalledOnce()
    expect(onSent).not.toHaveBeenCalled()
    // The user cancels
    drop(KEY)
    expect(onSent).not.toHaveBeenCalled()
    stop()
})

test('two drafts do not touch each other', async () => {
    const other = replyKey('b')
    const { save, resolve } = heldSave()
    const place = { document: 'doc', filter: 'open' as const }
    start(KEY, place)
    start(other, place)
    write(KEY, 'One')
    write(other, 'Two')
    expect(draft().record).not.toBe(draft(other).record)
    const sent = sendDraft(KEY, save, vi.fn())
    expect(draft(other)).toMatchObject({ body: 'Two', isSending: false })
    resolve()
    await sent
    expect(draft(other).body).toBe('Two')
})

test('the answer of a save does not touch a draft that began later', async () => {
    const { save, resolve } = heldSave()
    write(KEY, 'Of the first user')
    const sent = sendDraft(KEY, save, vi.fn())
    useCommentDraftStore.setState(useCommentDraftStore.getInitialState())
    write(KEY, 'Of the next user')
    resolve()
    await sent
    expect(draft().body).toBe('Of the next user')
})
