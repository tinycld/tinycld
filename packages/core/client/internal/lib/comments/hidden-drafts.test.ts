import { hiddenDrafts } from '@tinycld/core/client/internal/lib/comments/hidden-drafts'
import { buildThreads } from '@tinycld/core/shared/lib/comments'
import { expect, test } from 'vitest'

const comment = (id: string, parent_id: string | null = null) => ({
    id,
    parent_id,
    body: id,
    resolved_at: null,
    author: 'ann',
    author_name: null,
    created_at: 1,
})

const groups = [
    { key: 'a1', label: 'A1', threads: buildThreads([comment('c1'), comment('c2', 'c1')]) },
]
const drafts = [
    { key: 'reply:c1', isTyped: true },
    { key: 'reply:gone', isTyped: true },
    { key: 'edit:c2', isTyped: true },
    { key: 'edit:lost', isTyped: true },
    { key: 'reply:empty', isTyped: false },
]
const keysOf = (part: { isReady?: boolean; isReadOnly?: boolean }) =>
    hiddenDrafts({ drafts, groups, isReady: true, isReadOnly: false, ...part }).map(
        ({ draftKey, reason }) => `${draftKey} ${reason}`
    )

test('gives the typed texts whose comment or thread is deleted', () => {
    expect(keysOf({})).toEqual(['reply:gone deleted', 'edit:lost deleted'])
})

test('gives each typed text while the user cannot write', () => {
    expect(keysOf({ isReadOnly: true })).toEqual([
        'reply:c1 readOnly',
        'reply:gone deleted',
        'edit:c2 readOnly',
        'edit:lost deleted',
    ])
})

test('gives nothing while the comments are not there', () => {
    expect(keysOf({ isReady: false })).toEqual([])
})
