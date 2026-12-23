// The steps of the crop dialog. Each one starts from the present crop, so a pinch and a drag at the same time add up.
import type { PictureSize } from '@tinycld/core/client/internal/lib/picture-size'
import { type CropRect, clampCrop, cropToTransform } from '@tinycld/core/shared/lib/avatar'

/**
 * Moves the picture by this number of pixels in a frame of `size`. A side that fits the frame has no room to move. Less
 * than one pixel is none too: the user would see no move, and a later zoom would show an edge.
 */
export function panned(crop: CropRect, dx: number, dy: number, size: number): CropRect {
    'worklet'
    const { width, height } = cropToTransform(crop, size)
    const [roomX, roomY] = [width - size, height - size]
    return clampCrop({
        ...crop,
        x: roomX < 1 ? crop.x : crop.x - dx / roomX,
        y: roomY < 1 ? crop.y : crop.y - dy / roomY,
    })
}

export function zoomedTo(crop: CropRect, zoom: number): CropRect {
    'worklet'
    return clampCrop({ ...crop, zoom })
}

/** The crop on a picture of this size, when the picture is there. */
export const withAspect = (crop: CropRect, { width, height }: PictureSize): CropRect =>
    clampCrop({ ...crop, aspect: width / height })

const percent = (part: number) => `${Math.round(part * 100)}%`

/** What a screen reader says after a step. */
export function cropText({ x, y, zoom, aspect }: CropRect): string {
    if (zoom === 1 && aspect === 1) {
        return 'The whole picture fills the frame. Zoom in to move it.'
    }
    return `Zoom ${percent(zoom)}. The frame is ${percent(x)} from the left and ${percent(y)} from the top.`
}
