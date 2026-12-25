import {
    countThreads,
    drawerRows,
    filterOfThread,
} from '@tinycld/core/client/internal/lib/comments/drawer-rows'
import { type BaseCommentRow, buildThreads } from '@tinycld/core/shared/lib/comments'
import { expect, test } from 'vitest'

const comment = (id: string, more: Partial<BaseCommentRow> = {}): BaseCommentRow => ({
    id,
    parent_id: null,
    body: id,
    resolved_at: null,
    author: 'ann',
    author_name: null,
    created_at: Number(id.replace(/\D/g, '')),
    ...more,
})

const GROUPS = [
    {
        key: 'a1',
        label: 'A1',
        threads: buildThreads([
            comment('c1'),
            comment('c2', { parent_id: 'c1' }),
            comment('c3', { resolved_at: 9 }),
        ]),
    },
    {
        key: 'gone',
        label: 'Gone',
        isOrphaned: true,
        threads: buildThreads([comment('c4'), comment('c5', { resolved_at: 9 })]),
    },
]

test('each thread counts in one chip, and a resolved orphan is resolved', () => {
    expect(countThreads(GROUPS)).toEqual({ open: 1, resolved: 2, orphaned: 1 })
    expect(filterOfThread(GROUPS, 'c1')).toBe('open')
    expect(filterOfThread(GROUPS, 'c4')).toBe('orphaned')
    expect(filterOfThread(GROUPS, 'c5')).toBe('resolved')
    expect(filterOfThread(GROUPS, 'none')).toBeNull()
    expect(filterOfThread(GROUPS, null)).toBeNull()
})

test('a chip shows a header, the comments and a footer, and no group without a thread', () => {
    const keysOf = (filter: Parameters<typeof drawerRows>[1]) =>
        drawerRows(GROUPS, filter).map(({ key }) => key)
    expect(keysOf('open')).toEqual(['group:a1', 'c1', 'c2', 'footer:c1'])
    expect(keysOf('orphaned')).toEqual(['group:gone', 'c4', 'footer:c4'])
    expect(keysOf('resolved')).toEqual([
        'group:a1',
        'c3',
        'footer:c3',
        'group:gone',
        'c5',
        'footer:c5',
    ])
    expect(drawerRows(GROUPS, 'open')[1]).toMatchObject({ isRoot: true, replyCount: 1 })
})
