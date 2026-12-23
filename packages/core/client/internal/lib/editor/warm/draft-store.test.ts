import { beforeEach, describe, expect, it } from 'vitest'
import { createDraftStore, dropSurfaceDraft, subscribeToDrafts } from './draft-store'
import { holdText, markUnsaved, textsToShow } from './kept-texts'

// `user-change.test.ts` has the change of the user
describe('draft store', () => {
    beforeEach(() => createDraftStore().clearAll())

    it('has nothing for a surface with no draft', () => {
        expect(createDraftStore().take('reply:1')).toBeNull()
    })

    it('gives a draft each time, and not only one time', () => {
        const drafts = createDraftStore()
        drafts.stash('reply:1', 'half a thought')
        expect(drafts.take('reply:1')).toBe('half a thought')
        expect(drafts.take('reply:1')).toBe('half a thought')
    })

    it('keeps the last draft of each surface', () => {
        const drafts = createDraftStore()
        drafts.stash('reply:1', 'first')
        drafts.stash('reply:2', 'other')
        drafts.stash('reply:1', 'second')
        expect(drafts.take('reply:1')).toBe('second')
        expect(drafts.take('reply:2')).toBe('other')
    })

    // An empty draft would hide the placeholder
    it('takes an empty text as no draft', () => {
        const drafts = createDraftStore()
        drafts.stash('reply:1', 'typed')
        drafts.stash('reply:1', '   \n  ')
        expect(drafts.take('reply:1')).toBeNull()
    })

    // The read of the editor is async, so the draft comes after the render that must show it
    it('tells a listener when a draft comes', () => {
        const drafts = createDraftStore()
        const seen: (string | null)[] = []
        const stop = subscribeToDrafts(() => seen.push(drafts.take('reply:1')))
        drafts.stash('reply:1', 'arrived late')
        stop()
        expect(seen).toEqual(['arrived late'])
    })

    it('drops one surface, with its unsaved text, and no other', () => {
        const drafts = createDraftStore()
        drafts.stash('reply:1', 'one')
        drafts.stash('reply:2', 'two')
        const html = Promise.resolve('<p>one</p>')
        const text = { owner: null, surfaceId: 'reply:1', html, isSent: false, value: '' }
        markUnsaved(holdText(text))
        // The save of this one never ends
        holdText(text)
        expect(textsToShow('reply:1', '')).toHaveLength(1)
        dropSurfaceDraft('reply:1')
        expect(drafts.take('reply:1')).toBeNull()
        expect(textsToShow('reply:1', '')).toHaveLength(0)
        expect(drafts.take('reply:2')).toBe('two')
    })
})
