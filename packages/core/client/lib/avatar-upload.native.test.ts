import { uploadFileToPickedFile } from '@tinycld/core/client/file-viewer/picked-file'
import { avatarUploadFile, prepareAvatarImage } from '@tinycld/core/client/lib/avatar-upload'
import { beforeEach, expect, test, vi } from 'vitest'

// Node cannot load the native modules. The web part has e2e tests.
const device = vi.hoisted(() => ({
    os: 'ios',
    /** The picture on the disk: its sides in the file, and after the turn of its EXIF data. Null is no picture. */
    picture: null as { width: number; height: number; isTurned: boolean } | null,
    written: [] as { uri: string; width: number; height: number; options: object }[],
    deleted: [] as string[],
}))

vi.mock('react-native', () => ({
    Platform: {
        get OS() {
            return device.os
        },
    },
    Image: {
        getSize: async () => {
            if (device.picture === null) throw new Error('no picture')
            const { width, height } = device.picture
            return { width, height }
        },
    },
}))

vi.mock('one', () => ({
    One: {
        Storage: localStorage,
        FileSystem: {
            File: class {
                size = 321
                constructor(readonly uri: string) {}
                delete() {
                    device.deleted.push(this.uri)
                }
            },
        },
        ImageManipulator: {
            // The rules of the native module: one side gives the other, and it refuses a large result
            transform: async (
                _uri: string,
                options: { resize?: { width?: number; height?: number }; quality?: number }
            ) => {
                if (device.picture === null) throw new Error('E_IMAGE_DECODE')
                const { isTurned, ...file } = device.picture
                const [width, height] = isTurned
                    ? [file.height, file.width]
                    : [file.width, file.height]
                const { resize } = options
                const scale = resize?.width
                    ? resize.width / width
                    : resize?.height
                      ? resize.height / height
                      : 1
                const size = {
                    width: Math.round(width * scale),
                    height: Math.round(height * scale),
                }
                if (size.width * size.height > 25_000_000) throw new Error('E_IMAGE_INPUT')
                const uri = `file:///cache/${device.written.length}`
                device.written.push({ uri, ...size, options })
                return { uri, ...size, size: 321 }
            },
        },
    },
}))
vi.mock('react-native-keychain', () => ({ getAllGenericPasswordServices: async () => [] }))
vi.mock('@ferrobase/client/auth/native', () => ({
    secureStorage: () => ({ get: async () => null, set: async () => {} }),
}))

/** The copy that the picker made in the cache. */
const PICKED = 'file:///picked'
const picked = (type: string) =>
    uploadFileToPickedFile({ uri: PICKED, name: 'IMG_1', type, size: 999 })

beforeEach(() => {
    Object.assign(device, { os: 'ios', picture: null, written: [], deleted: [] })
})

test.each([
    ['wide', { width: 8000, height: 6000, isTurned: false }, [1024, 768]],
    ['tall', { width: 6000, height: 8000, isTurned: false }, [768, 1024]],
    ['tall after its turn', { width: 8000, height: 6000, isTurned: true }, [768, 1024]],
    ['wide after its turn', { width: 6000, height: 8000, isTurned: true }, [1024, 768]],
    ['small', { width: 300, height: 200, isTurned: false }, [300, 200]],
])('a photo that is %s fits into 1024 px', async (_name, picture, [width, height]) => {
    device.picture = picture
    const { uri } = await prepareAvatarImage(picked('image/heic'))
    const result = device.written.at(-1)
    expect(result).toMatchObject({ uri, width, height })
    // No other temporary file stays
    const others = device.written.slice(0, -1).map(file => file.uri)
    expect(device.deleted).toEqual([...others, PICKED])
})

test.each([
    ['a guess', { width: 8000, height: 6000, isTurned: false }, [512, 384]],
    ['a second try', { width: 8000, height: 6000, isTurned: true }, [384, 512]],
])('a logo fits into its own longest edge after %s', async (_name, picture, [width, height]) => {
    device.picture = picture
    const { uri } = await prepareAvatarImage(picked('image/png'), 512)
    expect(device.written.at(-1)).toMatchObject({ uri, width, height })
})

// The manipulator of Android decodes the whole photo, and a photo that does not fit into the memory ends the app
test('Android takes a photo of 13 megapixels, and refuses a larger one before it decodes it', async () => {
    device.os = 'android'
    // Cameras that the maker sells with 13 megapixels
    for (const [width, height] of [
        [4160, 3120],
        [4208, 3120],
        [4224, 3136],
    ]) {
        device.picture = { width, height, isTurned: false }
        await prepareAvatarImage(picked('image/jpeg'))
    }
    expect(device.written).toHaveLength(3)

    for (const [width, height] of [
        [4608, 3456],
        [1000, 20_000],
    ]) {
        device.picture = { width, height, isTurned: false }
        await expect(prepareAvatarImage(picked('image/jpeg'))).rejects.toThrow(
            'This photo is too large. Choose one with 13 megapixels or fewer.'
        )
    }
    expect(device.written).toHaveLength(3)
    // Also the copies of the refused photos
    expect(device.deleted).toEqual(Array(5).fill(PICKED))
})

test('a PNG stays one, and each other type becomes a JPEG', async () => {
    device.picture = { width: 300, height: 200, isTurned: false }
    const png = await prepareAvatarImage(picked('image/png'))
    expect(avatarUploadFile(png, 'logo')).toMatchObject({ name: 'logo.png', type: 'image/png' })
    // The native module refuses a quality for a PNG
    expect(device.written[0].options).toEqual({ format: 'png' })
    const heic = await prepareAvatarImage(picked('image/heic'))
    const file = avatarUploadFile(heic, 'avatar')
    expect(file).toEqual({ uri: heic.uri, name: 'avatar.jpg', type: 'image/jpeg', size: 321 })
    expect(device.written[1].options).toEqual({ format: 'jpeg', quality: 0.85 })
})

test('"release" deletes the file that the app wrote', async () => {
    device.picture = { width: 300, height: 200, isTurned: false }
    const { uri, release } = await prepareAvatarImage(picked('image/jpeg'))
    expect(device.deleted).toEqual([PICKED])
    release()
    expect(device.deleted).toEqual([PICKED, uri])
})

test('a file that is no picture gives a text for the user', async () => {
    await expect(prepareAvatarImage(picked('image/jpeg'))).rejects.toThrow(
        'We could not read this picture'
    )
    expect(device.deleted).toEqual([PICKED])
})
