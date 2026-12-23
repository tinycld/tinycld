import type { CropRect } from '@tinycld/core/shared/lib/avatar'

export interface CropEditorHandle {
    /** The present crop. On a device it is not in the state of React. */
    crop: () => CropRect
}

export interface CropEditorProps {
    imageUri: string
    initialCrop: CropRect
    /** The side of the frame in pixels. */
    size: number
    /** The radius of its corners. */
    radius: number
    onLoadError: () => void
}
