// @vitest-environment happy-dom
import { tellNotAdded } from '@tinycld/core/client/internal/lib/file-drop/drop-messages'
import {
    type DroppedFiles,
    notAddedOf,
} from '@tinycld/core/client/internal/lib/file-drop/dropped-files'
import { fileOf } from '@tinycld/core/client/internal/lib/file-drop/test-transfer'
import { useToastStore } from '@tinycld/core/client/lib/stores/toast-store'
import { beforeEach, expect, it } from 'vitest'

const toasts = () => useToastStore.getState().toasts.map(({ title, body }) => [title, body])

function tell(names: string[], more: Partial<DroppedFiles> = {}) {
    const files = names.map(name => fileOf(name))
    const nothing = { hasFolder: false, unreadable: [], hasLostPictures: false }
    tellNotAdded(notAddedOf({ ...nothing, files, ...more }))
}

beforeEach(() => useToastStore.setState({ toasts: [] }))

it('names each file, and of many files the first ones and a count', () => {
    tell(['a.pdf'])
    tell(['a', 'b'], { unreadable: ['c'] })
    tell(['a', 'b', 'c', 'd', 'e'])
    expect(toasts()).toEqual([
        ['This file cannot be added here', 'a.pdf'],
        ['3 files cannot be added here', 'a, b, c'],
        ['5 files cannot be added here', 'a, b, c and 2 more'],
    ])
})

it('cuts a long name, and not in the middle of a character', () => {
    tell(['😀'.repeat(300)])
    expect(toasts()[0][1]).toBe(`${'😀'.repeat(100)}…`)
})

it('tells of a folder, and says nothing when nothing is left', () => {
    tell([])
    expect(toasts()).toEqual([])
    tell(['a.pdf'], { hasFolder: true })
    expect(toasts().map(([title]) => title)).toEqual([
        'Folders cannot be added',
        'This file cannot be added here',
    ])
})

it('tells of the pictures of a copied text in one sentence, with no name', () => {
    tell([], { hasLostPictures: true })
    expect(toasts()).toEqual([['The pictures in the copied text cannot be added here.', undefined]])
})
