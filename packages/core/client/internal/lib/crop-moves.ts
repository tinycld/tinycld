// The steps of the crop dialog. Each one starts from the present crop, so a pinch and a drag at the same time add up.
import { type CropRect, clampCrop } from '@tinycld/core/shared/lib/avatar'

/** Moves the picture by this number of pixels in a frame of `size`. At zoom 1 the picture has no room to move. */
export function panned(crop: CropRect, dx: number, dy: number, size: number): CropRect {
    'worklet'
    const room = size * (crop.zoom - 1)
    if (room <= 0) return crop
    return clampCrop({ ...crop, x: crop.x - dx / room, y: crop.y - dy / room })
}

export function zoomedTo(crop: CropRect, zoom: number): CropRect {
    'worklet'
    return clampCrop({ ...crop, zoom })
}

const percent = (part: number) => `${Math.round(part * 100)}%`

/** What a screen reader says after a step. */
export function cropText({ x, y, zoom }: CropRect): string {
    if (zoom === 1) return 'The whole picture fills the frame. Zoom in to move it.'
    return `Zoom ${percent(zoom)}. The frame is ${percent(x)} from the left and ${percent(y)} from the top.`
}
