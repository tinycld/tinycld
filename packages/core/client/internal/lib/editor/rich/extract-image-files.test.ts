import {
    fileOf,
    type Given,
    transferOf,
} from '@tinycld/core/client/internal/lib/file-drop/test-transfer'
import { type Node, Schema, Slice } from '@tiptap/pm/model'
import { describe, expect, it } from 'vitest'
import { isDragOfOtherFiles, shareFiles } from './extract-image-files'

const schema = new Schema({
    nodes: {
        doc: { content: 'block+' },
        paragraph: { group: 'block', content: 'text*' },
        image: { group: 'block' },
        text: {},
    },
})
const sliceOf = (block: Node) => new Slice(schema.node('doc', null, [block]).content, 0, 0)
/** What the editor makes of the data beside the files. */
const textSlice = (text: string) => sliceOf(schema.node('paragraph', null, [schema.text(text)]))
const pictureSlice = sliceOf(schema.node('image'))

describe('shareFiles', () => {
    const png = fileOf('a.png', 'image/png')
    const pdf = fileOf('b.pdf', 'application/pdf')

    /** The names for the editor, the names that are left, and if the editor puts the rest of the data in the text. */
    function shared(given: Given, slice = Slice.empty, takesImages = true) {
        const share = shareFiles(transferOf(given), slice, takesImages)
        if (!share) return null
        const { images, rest, keepsContent } = share
        const namesOf = (files: File[]) => files.map(({ name }) => name).join(' ')
        return [namesOf(images), namesOf(rest.files), keepsContent]
    }

    it('gives the images to the editor, and leaves each other file', () => {
        expect(shared({ files: [png, pdf] })).toEqual(['a.png', 'b.pdf', false])
        expect(shared({ files: [png] })).toEqual(['a.png', '', false])
        expect(shared({ files: [pdf] })).toEqual(['', 'b.pdf', false])
        const withNoImages = shared({ files: [png, pdf] }, Slice.empty, false)
        expect(withNoImages).toEqual(['', 'a.png b.pdf', false])
    })

    it('has nothing to share with no file', () => {
        expect(shared({})).toBeNull()
        expect(shared({ plain: 'a text' }, textSlice('a text'))).toBeNull()
    })

    it('tells of a folder', () => {
        const share = shareFiles(transferOf({ files: [png], folders: ['p'] }), Slice.empty, true)
        expect(share?.images).toEqual([png])
        expect(share?.rest).toEqual({ files: [], hasFolder: true })
    })

    // An office program gives a picture of the copied text too
    it('keeps the text, and an image beside it is only a picture of it', () => {
        const given = { plain: 'a text', html: '<p>a text</p>' }
        const slice = textSlice('a text')
        expect(shared({ ...given, files: [png] }, slice)).toEqual(['', '', true])
        expect(shared({ ...given, files: [png] }, slice, false)).toEqual(['', '', true])
        expect(shared({ ...given, files: [png, pdf] }, slice)).toEqual(['', 'b.pdf', true])
    })

    // An image of a web page comes as a file and as HTML
    it('takes a picture one time', () => {
        const given = { files: [png], html: '<img src="https://one.example/a.png">' }
        expect(shared(given, pictureSlice)).toEqual(['a.png', '', false])
        expect(shared(given, pictureSlice, false)).toEqual(['', '', true])
    })

    it('takes a picture and not its address, and an editor with no images takes the address', () => {
        const address = 'https://one.example/a.png'
        const given = { files: [png], plain: address }
        expect(shared(given, textSlice(address))).toEqual(['a.png', '', false])
        expect(shared(given, textSlice(address), false)).toEqual(['', '', true])
    })

    // A file manager gives the names or the paths of the files as a text
    it('does not take the names of the files for a text', () => {
        for (const plain of ['a.png\rb.pdf', '/home/ann/a.png\nfile:///home/ann/b.pdf']) {
            const given = { files: [png, pdf], plain }
            expect(shared(given, textSlice(plain))).toEqual(['a.png', 'b.pdf', false])
        }
        const folder = shared({ folders: ['photos'], plain: 'photos' }, textSlice('photos'))
        expect(folder).toEqual(['', '', false])
        const news = shared({ files: [pdf], plain: 'b.pdf is new' }, textSlice('b.pdf is new'))
        expect(news).toEqual(['', 'b.pdf', true])
    })
})

describe('isDragOfOtherFiles', () => {
    // During a drag, a browser tells the types and gives no file
    const dragOf = (types: string[], ...itemTypes: string[]) => ({
        dataTransfer: {
            types,
            items: itemTypes.map(type => ({ kind: 'file', type, getAsFile: () => null })),
        },
    })

    it('is true for files with no image', () => {
        expect(isDragOfOtherFiles(dragOf(['Files'], 'application/pdf', 'text/plain'), true)).toBe(
            true
        )
        expect(isDragOfOtherFiles(dragOf(['Files'], 'application/pdf', 'image/png'), true)).toBe(
            false
        )
    })

    it('is false when the browser does not tell the type', () => {
        expect(isDragOfOtherFiles(dragOf(['Files']), true)).toBe(false)
        expect(isDragOfOtherFiles(dragOf(['Files'], ''), true)).toBe(false)
        expect(isDragOfOtherFiles(dragOf(['Files'], 'application/x-moz-file'), true)).toBe(false)
    })

    it('is true for each file when the editor takes no images', () => {
        expect(isDragOfOtherFiles(dragOf(['Files'], 'image/png'), false)).toBe(true)
        expect(isDragOfOtherFiles(dragOf(['Files']), false)).toBe(true)
    })

    it('is false for a text, also with a file beside it', () => {
        for (const types of [['text/plain'], ['text/html', 'Files'], ['text/plain', 'Files']]) {
            expect(isDragOfOtherFiles(dragOf(types, 'application/pdf'), false)).toBe(false)
        }
        expect(isDragOfOtherFiles({ dataTransfer: null }, false)).toBe(false)
    })
})
