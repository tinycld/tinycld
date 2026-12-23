import { thumbnailFileOf } from '@tinycld/core/client/internal/file-viewer/thumbnail-file'
import { expect, test } from 'vitest'

const image = { fileId: 'big', displayName: 'a.png', mimeType: 'image/png', size: 1 }
const pdf = { ...image, mimeType: 'application/pdf' }

test('a file of its own for the thumbnail wins, and shows as it is', () => {
    const own = { id: 'small', size: null }
    expect(thumbnailFileOf({ ...pdf, thumbnailFileId: 'small' })).toEqual(own)
    const both = { ...image, thumbnailFileId: 'small', thumbnailSize: '200x200' }
    expect(thumbnailFileOf(both)).toEqual(own)
})

test('an image shows a size of its field, and no list loads the full image', () => {
    expect(thumbnailFileOf({ ...image, thumbnailSize: '200x200' })).toEqual({
        id: 'big',
        size: '200x200',
    })
    expect(thumbnailFileOf(image)).toBeNull()
})

test('the server makes no thumbnail of these types', () => {
    for (const mimeType of ['application/pdf', 'image/svg+xml', 'image/heic', 'video/mp4']) {
        expect(thumbnailFileOf({ ...image, mimeType, thumbnailSize: '200x200' })).toBeNull()
    }
})

test('a shared file has none: a visitor cannot get a signed address', () => {
    const shared = { ...image, url: 'https://x/s', thumbnailFileId: 'small', thumbnailSize: '1x1' }
    expect(thumbnailFileOf(shared)).toBeNull()
    expect(thumbnailFileOf(null)).toBeNull()
})
