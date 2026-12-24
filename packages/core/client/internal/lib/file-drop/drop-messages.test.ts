// @vitest-environment happy-dom
import { tellNotAdded } from '@tinycld/core/client/internal/lib/file-drop/drop-messages'
import { useToastStore } from '@tinycld/core/client/lib/stores/toast-store'
import { beforeEach, expect, it } from 'vitest'

const toasts = () => useToastStore.getState().toasts.map(({ title, body }) => [title, body])
const filesOf = (...names: string[]) => names.map(name => ({ name }))

beforeEach(() => useToastStore.setState({ toasts: [] }))

it('names each file, and of many files the first ones and a count', () => {
    tellNotAdded({ files: filesOf('a.pdf'), hasFolder: false })
    tellNotAdded({ files: filesOf('a', 'b', 'c'), hasFolder: false })
    tellNotAdded({ files: filesOf('a', 'b', 'c', 'd', 'e'), hasFolder: false })
    expect(toasts()).toEqual([
        ['This file cannot be added here', 'a.pdf'],
        ['3 files cannot be added here', 'a, b, c'],
        ['5 files cannot be added here', 'a, b, c and 2 more'],
    ])
})

it('tells of a folder, and says nothing when nothing is left', () => {
    tellNotAdded({ files: [], hasFolder: false })
    expect(toasts()).toEqual([])
    tellNotAdded({ files: filesOf('a.pdf'), hasFolder: true })
    expect(toasts().map(([title]) => title)).toEqual([
        'Folders cannot be added',
        'This file cannot be added here',
    ])
})
