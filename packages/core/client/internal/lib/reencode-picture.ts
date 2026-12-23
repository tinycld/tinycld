import {
    fitWithinMaxEdge,
    JPEG_QUALITY,
    type ReencodedPicture,
    type ReencodedType,
    reencodedType,
} from '@tinycld/core/client/internal/lib/picture-size'
import { type UploadFile, uploadFileUri } from '@tinycld/core/client/lib/upload-file'

/** Reads the picture and writes it again. It rejects for a file that this browser or device cannot read. */
export async function reencodePicture(
    file: UploadFile,
    type: string,
    maxEdge?: number
): Promise<ReencodedPicture> {
    const outputType = reencodedType(type)
    const blob = await draw(await load(file), outputType, maxEdge)
    const uri = URL.createObjectURL(blob)
    return {
        uri,
        type: outputType,
        // From the blob and not from `uri`: the page policy of the server refuses a `fetch` of that address
        asFile: name => new File([blob], name, { type: outputType }),
        release: () => URL.revokeObjectURL(uri),
    }
}

async function load(file: UploadFile): Promise<HTMLImageElement> {
    const uri = uploadFileUri(file)
    try {
        // An image element turns the picture as its EXIF data says
        const image = new window.Image()
        image.src = uri
        await image.decode()
        return image
    } finally {
        URL.revokeObjectURL(uri)
    }
}

async function draw(image: HTMLImageElement, type: ReencodedType, maxEdge?: number): Promise<Blob> {
    const { naturalWidth, naturalHeight } = image
    // An SVG file can have no size of its own
    if (naturalWidth === 0 || naturalHeight === 0) throw new Error('the picture has no size')
    const canvas = document.createElement('canvas')
    const { width, height } = fitWithinMaxEdge(naturalWidth, naturalHeight, maxEdge)
    Object.assign(canvas, { width, height })
    const context = canvas.getContext('2d')
    if (context === null) throw new Error('the browser gave no canvas')
    if (type === 'image/jpeg') {
        // A JPEG has no transparent parts, and without this they are black
        context.fillStyle = 'white'
        context.fillRect(0, 0, width, height)
    }
    context.imageSmoothingQuality = 'high'
    context.drawImage(image, 0, 0, width, height)
    const blob = await new Promise<Blob | null>(resolve => {
        canvas.toBlob(resolve, type, JPEG_QUALITY)
    })
    if (blob === null) throw new Error('the browser wrote no picture')
    return blob
}
