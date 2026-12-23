import {
    documentAssetToPickedFile,
    imageAssetToPickedFile,
    uploadFileToPickedFile,
} from '@tinycld/core/client/file-viewer/picked-file'
import type { LocalFile } from '@tinycld/core/client/lib/upload-file-types'
import { describe, expect, it } from 'vitest'

// As `uploadFileFromUri` of native: a unit test of this platform loads the web one, which refuses a URI
const SIZE_ON_DISK = 777
const toFile = (uri: string, name: string, type: string): LocalFile => ({
    uri,
    name,
    type,
    size: SIZE_ON_DISK,
})

describe('documentAssetToPickedFile', () => {
    it('uses the asset name and mimeType when present', () => {
        const result = documentAssetToPickedFile(
            {
                uri: 'file:///tmp/doc.pdf',
                name: 'invoice.pdf',
                mimeType: 'application/pdf',
                size: 1234,
            },
            toFile
        )
        expect(result.name).toBe('invoice.pdf')
        expect(result.type).toBe('application/pdf')
        expect(result.size).toBe(1234)
    })

    it('derives a name from the URI when name is missing', () => {
        const result = documentAssetToPickedFile(
            {
                uri: 'file:///tmp/derived.txt',
                name: null,
                mimeType: 'text/plain',
                size: 10,
            },
            toFile
        )
        expect(result.name).toBe('derived.txt')
    })

    it('falls back to "document" and octet-stream when nothing else is known', () => {
        const result = documentAssetToPickedFile(
            {
                uri: '',
                name: null,
                mimeType: null,
                size: null,
            },
            toFile
        )
        expect(result.name).toBe('document')
        expect(result.type).toBe('application/octet-stream')
        expect(result.size).toBe(SIZE_ON_DISK)
    })

    it('strips a query string from URI-derived names', () => {
        const result = documentAssetToPickedFile(
            {
                uri: 'content://com.android.providers/document?param=1',
                name: null,
                mimeType: 'application/pdf',
                size: 42,
            },
            toFile
        )
        expect(result.name).toBe('document')
    })
})

describe('imageAssetToPickedFile', () => {
    it('uses the picker fileName when present', () => {
        const result = imageAssetToPickedFile(
            {
                uri: 'file:///tmp/IMG_42.jpg',
                fileName: 'family.jpg',
                mimeType: 'image/jpeg',
                fileSize: 999,
                type: 'image',
            },
            toFile
        )
        expect(result.name).toBe('family.jpg')
        expect(result.type).toBe('image/jpeg')
        expect(result.size).toBe(999)
    })

    it('derives an image fallback name with a .jpg extension when nothing else is known', () => {
        const result = imageAssetToPickedFile(
            {
                uri: '',
                fileName: null,
                mimeType: null,
                fileSize: null,
                type: 'image',
            },
            toFile
        )
        expect(result.name).toMatch(/^IMG_\d+\.jpg$/)
        expect(result.type).toBe('image/jpeg')
    })

    it('uses an mp4 fallback for video type', () => {
        const result = imageAssetToPickedFile(
            {
                uri: '',
                fileName: null,
                mimeType: null,
                fileSize: null,
                type: 'video',
            },
            toFile
        )
        expect(result.name).toMatch(/^IMG_\d+\.mp4$/)
        expect(result.type).toBe('video/mp4')
    })

    it('respects an explicit mimeType for the extension', () => {
        const result = imageAssetToPickedFile(
            {
                uri: 'file:///tmp/foo.heic',
                fileName: null,
                mimeType: 'image/heic',
                fileSize: 100,
                type: 'image',
            },
            toFile
        )
        expect(result.name).toBe('foo.heic')
        expect(result.type).toBe('image/heic')
    })
})

describe('a picker that gives no size', () => {
    it('gives the size of the file on the disk', () => {
        const result = imageAssetToPickedFile({ uri: 'file:///cache/a.jpg' }, toFile)
        expect(result.size).toBe(SIZE_ON_DISK)
    })
})

describe('native picker assets', () => {
    it('wrap the file on disk as an upload part carrying the picked name and type', () => {
        const result = imageAssetToPickedFile(
            {
                uri: 'file:///cache/ImagePicker/7F3A.jpg',
                fileName: 'family.jpg',
                mimeType: 'image/jpeg',
                fileSize: 999,
                type: 'image',
            },
            toFile
        )
        expect(result.file.name).toBe('family.jpg')
        expect(result.file.type).toBe('image/jpeg')
    })
})

describe('uploadFileToPickedFile', () => {
    it('passes through the File object directly', () => {
        const file = new File([new Uint8Array(5)], 'photo.png', { type: 'image/png' })
        const result = uploadFileToPickedFile(file)
        expect(result.name).toBe('photo.png')
        expect(result.type).toBe('image/png')
        expect(result.size).toBe(5)
        expect(result.file).toBe(file)
    })
})
