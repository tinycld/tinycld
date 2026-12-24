import {
    fileOf,
    type Given,
    transferOf,
} from '@tinycld/core/client/internal/lib/file-drop/test-transfer'
import { type Node, Schema, Slice } from '@tiptap/pm/model'
import { describe, expect, it } from 'vitest'
import { isDragOfOtherFiles, shareFiles, withoutLocalPictures } from './extract-image-files'

const schema = new Schema({
    nodes: {
        doc: { content: 'block+' },
        paragraph: { group: 'block', content: 'text*' },
        image: { group: 'block', attrs: { src: { default: null } } },
        text: {},
    },
})
const sliceOf = (...blocks: Node[]) => new Slice(schema.node('doc', null, blocks).content, 0, 0)
const paragraph = (text: string) => schema.node('paragraph', null, [schema.text(text)])
const picture = (src: string) => schema.node('image', { src })
/** What the editor makes of the data beside the files. */
const textSlice = (text: string) => sliceOf(paragraph(text))

const WEB = 'https://one.example/a.png'
const LOCAL = '<img width="9" alt="a > b" src="file:///C:/clip/image001.png">'

describe('shareFiles', () => {
    const png = fileOf('a.png', 'image/png')
    const jpg = fileOf('c.jpg', 'image/jpeg')
    const pdf = fileOf('b.pdf', 'application/pdf')

    /** The names for the editor, the names that are left, and if the editor puts the rest of the data in the text. */
    function shared(given: Given, slice = Slice.empty, takesImages = true) {
        const share = shareFiles(transferOf(given), slice, takesImages)
        if (!share) return null
        const { images, rest, keepsContent } = share
        const left = [...rest.files.map(({ name }) => name), ...rest.unreadable]
        return [images.map(({ name }) => name).join(' '), left.join(' '), keepsContent]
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

    it('tells of a folder, and names a file that the browser does not give', () => {
        const given = { files: [png], folders: ['p'], unreadable: ['d.png'] }
        const share = shareFiles(transferOf(given), Slice.empty, true)
        expect(share?.images).toEqual([png])
        expect(share?.rest).toEqual({ files: [], hasFolder: true, unreadable: ['d.png'] })
        expect(shared({ unreadable: ['d.png'] })).toEqual(['', 'd.png', false])
    })

    // An office program gives a picture of the copied text too
    it('leaves out only the one image that is a picture of the text beside it', () => {
        const given = { plain: 'a text', html: '<p>a text</p>' }
        const slice = textSlice('a text')
        expect(shared({ ...given, files: [png] }, slice)).toEqual(['', '', true])
        expect(shared({ ...given, files: [png] }, slice, false)).toEqual(['', '', true])
        expect(shared({ ...given, files: [png, pdf] }, slice)).toEqual(['', 'b.pdf', true])
    })

    it('gives or names each other image beside a text', () => {
        const slice = textSlice('a text')
        const two = { plain: 'a text', html: '<p>a text</p>', files: [png, jpg] }
        expect(shared(two, slice)).toEqual(['a.png c.jpg', '', true])
        expect(shared(two, slice, false)).toEqual(['', 'a.png c.jpg', true])
        const withNoHtml = { plain: 'a text', files: [png] }
        expect(shared(withNoHtml, slice)).toEqual(['a.png', '', true])
        expect(shared(withNoHtml, slice, false)).toEqual(['', 'a.png', true])
    })

    // An image of a web page comes as a file and as HTML
    it('takes a picture of a web page one time', () => {
        const given = { files: [png], html: `<img src="${WEB}">` }
        const one = sliceOf(picture(WEB))
        expect(shared(given, one)).toEqual(['a.png', '', false])
        expect(shared(given, one, false)).toEqual(['', '', true])
        // The content has more than the file
        expect(shared(given, sliceOf(picture(WEB), picture(`${WEB}?2`)))).toEqual(['', '', true])
        // The files have more than the content
        const two = { ...given, files: [png, jpg] }
        expect(shared(two, one)).toEqual(['a.png c.jpg', '', false])
        expect(shared(two, one, false)).toEqual(['', 'a.png c.jpg', true])
    })

    it('does not count a picture that no browser can load', () => {
        const given = { files: [png], plain: 'a text', html: `<p>a text</p>${LOCAL}` }
        const slice = textSlice('a text')
        expect(shared(given, slice)).toEqual(['a.png', '', true])
        expect(shared(given, slice, false)).toEqual(['', 'a.png', true])
        expect(shared({ ...given, files: [] }, slice)).toEqual(['', 'image001.png', true])
        const onlyData = { files: [png], html: '<img src="data:image/png;base64,AAAA">' }
        expect(shared(onlyData, sliceOf(picture('data:image/png;base64,AAAA')), false)).toEqual([
            '',
            'a.png',
            false,
        ])
    })

    it('does not take blank HTML for content', () => {
        const given = { files: [png], html: '<p>&nbsp;</p>' }
        expect(shared(given, textSlice('\u00a0'), false)).toEqual(['', 'a.png', false])
        expect(shared(given, textSlice('\u00a0'))).toEqual(['a.png', '', false])
    })

    it('takes a picture and not its address, and an editor with no images takes the address', () => {
        const given = { files: [png], plain: WEB }
        expect(shared(given, textSlice(WEB))).toEqual(['a.png', '', false])
        expect(shared(given, textSlice(WEB), false)).toEqual(['', 'a.png', true])
    })

    // A file manager gives the names or the paths of the files as a text
    it('does not take the names of the files for a text', () => {
        for (const plain of ['a.png\rb.pdf', '/home/ann/a.png\nfile:///home/ann/b.pdf']) {
            const given = { files: [png, pdf], plain }
            expect(shared(given, textSlice(plain))).toEqual(['a.png', 'b.pdf', false])
        }
        const onWindows = 'C:\\files\\b.pdf'
        const path = shared({ files: [pdf], plain: onWindows }, textSlice(onWindows))
        expect(path).toEqual(['', 'b.pdf', false])
        const folder = shared({ folders: ['photos'], plain: 'photos' }, textSlice('photos'))
        expect(folder).toEqual(['', '', false])
    })

    it('keeps a text that has the name of a file in it', () => {
        const texts = ['b.pdf is new', 'Please look at img/b.pdf', 'File: contract of ACME']
        for (const plain of texts) {
            expect(shared({ files: [pdf], plain }, textSlice(plain))).toEqual(['', 'b.pdf', true])
        }
    })
})

it('withoutLocalPictures removes only a picture on the disk of the user', () => {
    const kept = `<p>a</p><img src="${WEB}"><img alt="file:" src="/api/files/f1">`
    expect(withoutLocalPictures(`${LOCAL}${kept}<IMG\nSRC='FILE:///x.png' />`)).toBe(kept)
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
