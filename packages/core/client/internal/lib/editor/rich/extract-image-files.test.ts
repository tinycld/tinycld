import { describe, expect, it } from 'vitest'
import {
    extractImageFilesFromDrop,
    extractImageFilesFromPaste,
    isDragOfOtherFiles,
} from './extract-image-files'

function makeFile(name: string, type: string): File {
    return new File([new Uint8Array(4)], name, { type })
}

describe('extractImageFilesFromDrop', () => {
    it('keeps image files and drops everything else', () => {
        const png = makeFile('a.png', 'image/png')
        const pdf = makeFile('b.pdf', 'application/pdf')
        const event = { dataTransfer: { files: [png, pdf] } }
        expect(extractImageFilesFromDrop(event)).toEqual([png])
    })

    it('returns [] with no dataTransfer or no files', () => {
        expect(extractImageFilesFromDrop({ dataTransfer: null })).toEqual([])
        expect(extractImageFilesFromDrop({ dataTransfer: { files: [] } })).toEqual([])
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

describe('extractImageFilesFromPaste', () => {
    it('keeps image items that yield a file', () => {
        const png = makeFile('a.png', 'image/png')
        const event = {
            clipboardData: {
                items: [
                    { kind: 'file', type: 'image/png', getAsFile: () => png },
                    { kind: 'string', type: 'text/plain', getAsFile: () => null },
                    {
                        kind: 'file',
                        type: 'application/pdf',
                        getAsFile: () => makeFile('b.pdf', 'application/pdf'),
                    },
                ],
            },
        }
        expect(extractImageFilesFromPaste(event)).toEqual([png])
    })

    it('returns [] with no clipboardData', () => {
        expect(extractImageFilesFromPaste({ clipboardData: null })).toEqual([])
    })
})
