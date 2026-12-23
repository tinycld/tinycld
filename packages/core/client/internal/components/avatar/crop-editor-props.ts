import type { CropLayoutProps } from '@tinycld/core/client/internal/components/avatar/CropLayout'
import type { CropRect } from '@tinycld/core/shared/lib/avatar'

export interface CropEditorHandle {
    /** The present crop. On a device it is not in the state of React. */
    crop: () => CropRect
}

export interface CropEditorProps extends Pick<CropLayoutProps, 'isLow' | 'onFrameAreaLayout'> {
    imageUri: string
    initialCrop: CropRect
    /** The crop after each move, or after each gesture on a device. */
    onCropChange: ((crop: CropRect) => void) | undefined
    /** The side of the frame in pixels. */
    size: number
    /** The radius of its corners. */
    radius: number
    onLoadError: () => void
}
