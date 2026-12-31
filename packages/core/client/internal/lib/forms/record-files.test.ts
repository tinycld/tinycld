import { FerrobaseError } from '@ferrobase/client'
import type { PickedFile } from '@tinycld/core/client/file-viewer/picked-file'
import { describe, expect, test } from 'vitest'
import { planFileWrites, type SentCache, sendFiles } from './record-files'

const sent = (id: string) => ({ id, name: `${id}.txt`, size: 1 })

describe('planFileWrites', () => {
    test('a new file of a single field takes the place of the old one', () => {
        const plan = planFileWrites(['old'], { sent: [sent('new')], multiple: false })
        expect(plan).toEqual({ insert: [sent('new')], remove: ['old'], ids: ['new'] })
    })

    test('a list keeps its files and gets the new ones', () => {
        const plan = planFileWrites(['old'], { sent: [sent('a'), sent('b')], multiple: true })
        expect(plan).toEqual({
            insert: [sent('a'), sent('b')],
            remove: [],
            ids: ['old', 'a', 'b'],
        })
    })

    // After a lost answer the server can have the write: the same try then writes nothing
    test('a file that the record has already is not inserted again', () => {
        const plan = planFileWrites(['new'], { sent: [sent('new')], multiple: false })
        expect(plan).toEqual({ insert: [], remove: [], ids: ['new'] })
    })

    test('a removed file leaves the list', () => {
        const plan = planFileWrites(['a', 'b'], { removed: ['a'], multiple: true })
        expect(plan).toEqual({ insert: [], remove: ['a'], ids: ['b'] })
        expect(planFileWrites(['b'], { removed: ['a'], multiple: true }).remove).toEqual([])
    })
})

const picked = (name: string, type = 'text/plain', size = 4): PickedFile => ({
    name,
    type,
    size,
    file: new File(['x'.repeat(size)], name, { type }),
})

/** A store that fails once for each name of `failing`. `found` is the type that it finds in the bytes. */
function fakeFiles(failing: Set<string> = new Set(), found = 'application/octet-stream') {
    const uploaded: string[] = []
    return {
        uploaded,
        uploadFile: async (file: PickedFile['file']) => {
            const { name } = file as File
            if (failing.delete(name)) throw new Error(`no ${name}`)
            uploaded.push(name)
            return { id: `id-${name}`, name, size: 4, type: found }
        },
    }
}

const options = (cache: SentCache = new Map()) => ({
    accept: [] as string[],
    signal: new AbortController().signal,
    cache,
})

describe('sendFiles', () => {
    test('a second try sends only the files that did not arrive, with the same ids', async () => {
        const files = fakeFiles(new Set(['b.txt']))
        const cache: SentCache = new Map()
        const two = [picked('a.txt'), picked('b.txt')]
        await expect(sendFiles(files, two, options(cache))).rejects.toThrow('no b.txt')
        const done = await sendFiles(files, two, options(cache))
        expect(done.map(file => file.id)).toEqual(['id-a.txt', 'id-b.txt'])
        expect(files.uploaded).toEqual(['a.txt', 'b.txt'])
    })

    test('an empty file and a type that the field does not take do not go out', async () => {
        const files = fakeFiles()
        await expect(
            sendFiles(files, [picked('a.txt', 'text/plain', 0)], options())
        ).rejects.toThrow('This file is empty.')
        const images = { ...options(), accept: ['image/*'] }
        await expect(sendFiles(files, [picked('a.txt')], images)).rejects.toThrow(
            'a.txt is not an accepted type'
        )
        expect(files.uploaded).toEqual([])
    })

    test('a file that the device cannot read is refused, and the others go on', async () => {
        const files = fakeFiles()
        const unreadable = new FerrobaseError('file_unreadable', 'This file cannot be read.')
        const uploadFile: typeof files.uploadFile = async file => {
            if ((file as File).name === 'gone.txt') throw unreadable
            return files.uploadFile(file)
        }
        const refused: string[] = []
        const done = await sendFiles({ uploadFile }, [picked('gone.txt'), picked('b.txt')], {
            ...options(),
            onRefused: file => refused.push(file.name),
        })
        expect(done.map(file => file.id)).toEqual(['id-b.txt'])
        expect(refused).toEqual(['gone.txt'])
    })

    // As the server of a web form: the bytes count, and not what the sender says
    test('a file whose bytes are of another type than it says is refused', async () => {
        const files = fakeFiles(new Set(), 'application/zip')
        const images = { ...options(), accept: ['image/*'] }
        await expect(sendFiles(files, [picked('a.png', 'image/png')], images)).rejects.toThrow(
            'a.png is not an accepted type'
        )
    })

    test('a claimed SVG passes when the server finds no other type', async () => {
        const images = { ...options(), accept: ['image/svg+xml'] }
        const done = await sendFiles(fakeFiles(), [picked('a.svg', 'image/svg+xml')], images)
        expect(done).toHaveLength(1)
    })
})
