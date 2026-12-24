import {
    JPEG_QUALITY,
    MAX_ANDROID_MEGAPIXELS,
    MAX_ANDROID_PIXELS,
    MAX_EDGE,
    type ReencodedPicture,
    type ReencodedType,
    reencodedType,
} from '@tinycld/core/client/internal/lib/picture-size'
import { log } from '@tinycld/core/client/lib/logger'
import {
    type UploadFile,
    uploadFileFromUri,
    uploadFileUri,
} from '@tinycld/core/client/lib/upload-file'
import { UserError } from '@tinycld/core/client/lib/user-error'
import { One } from 'one'
import { Image, Platform } from 'react-native'

/** Takes a file of a picker and deletes it: it is a copy in the cache, with the full size of the photo. */
export async function reencodePicture(
    file: UploadFile,
    type: string,
    maxEdge = MAX_EDGE
): Promise<ReencodedPicture> {
    const outputType = reencodedType(type)
    const source = uploadFileUri(file)
    try {
        const uri = await transform(source, outputType, maxEdge)
        return {
            uri,
            type: outputType,
            asFile: name => uploadFileFromUri(uri, name, outputType),
            release: () => remove(uri),
        }
    } finally {
        remove(source)
    }
}

/** The manipulator turns the picture as its EXIF data says. */
async function transform(source: string, type: ReencodedType, maxEdge: number): Promise<string> {
    const write = (resize?: { width: number } | { height: number }) =>
        One.ImageManipulator.transform(source, {
            resize,
            ...(type === 'image/png'
                ? { format: 'png' as const }
                : // The manipulator refuses a quality for a PNG
                  { format: 'jpeg' as const, quality: JPEG_QUALITY }),
        })
    // From the header of the file: the manipulator cannot write a large photo again in its full size to measure it
    const { width, height } = await Image.getSize(source)
    refuseTooLarge(width, height)
    if (Math.max(width, height) <= maxEdge) return (await write()).uri

    const byWidth = { width: maxEdge }
    const byHeight = { height: maxEdge }
    const [guess, other] = width >= height ? [byWidth, byHeight] : [byHeight, byWidth]
    const result = await write(guess)
    if (Math.max(result.width, result.height) <= maxEdge) return result.uri
    // The header has the sides of a photo before its turn, so the guess was the short side
    remove(result.uri)
    return (await write(other)).uri
}

/** iOS needs no limit: its manipulator writes the small picture with no full copy of the photo in the memory. */
function refuseTooLarge(width: number, height: number): void {
    if (Platform.OS !== 'android' || width * height <= MAX_ANDROID_PIXELS) return
    throw new UserError(
        `This photo is too large. Choose one with ${MAX_ANDROID_MEGAPIXELS} megapixels or fewer.`
    )
}

function remove(uri: string): void {
    try {
        new One.FileSystem.File(uri).delete()
    } catch (error) {
        // The system empties the folder of the cache when it needs the space
        log.warn('core.picture.remove', 'a temporary picture stays in the cache', {
            error: String(error),
        })
    }
}
