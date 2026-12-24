import type { PickedFile } from '@tinycld/core/client/file-viewer/picked-file'
import { type PickerSource, usePickFiles } from '@tinycld/core/client/file-viewer/use-pick-files'
import type { ReencodedPicture } from '@tinycld/core/client/internal/lib/picture-size'
import { reencodePicture } from '@tinycld/core/client/internal/lib/reencode-picture'
import { log } from '@tinycld/core/client/lib/logger'
import type { UploadFile } from '@tinycld/core/client/lib/upload-file'
import { UserError } from '@tinycld/core/client/lib/user-error'

/**
 * A picture for `AvatarCropper` (`uri`) and for the upload after it: a PNG or a JPEG, upright, with its longest edge at
 * 1024 px at most, or at `maxEdge`.
 *
 * Call `release()` one time, when the dialog is closed and no upload needs the picture: after a cancel, at the end of the
 * upload, and when the screen goes away with the dialog open. On a device the upload reads the file while it runs.
 */
export type PreparedAvatarImage = ReencodedPicture

export interface PickAvatarImageOptions {
    /** The sources to offer on native. The default is for a photo: the library and the camera. */
    sources?: PickerSource[]
    /** The longest edge of the picture. The default is 1024 px, and a PNG of that size can have 4 MB. */
    maxEdge?: number
}

/**
 * Gives `pickAvatarImage`, for the photo of a person and for a logo. It resolves with null when the user cancels, and
 * rejects with a text for the user when the file is no picture. Call it from the press, with no wait before it.
 *
 * `onPicked` runs when the user chose a file. A large photo then needs some seconds, so tell the user. `usePhotoPick` of
 * the settings is the example: it also releases a picture that comes too late.
 *
 *     const pickAvatarImage = usePickAvatarImage()
 *     const picking = pickAvatarImage(() => setIsReading(true))
 */
export function usePickAvatarImage({
    sources = ['photoLibrary', 'camera'],
    maxEdge,
}: PickAvatarImageOptions = {}): (onPicked?: () => void) => Promise<PreparedAvatarImage | null> {
    const { pickFiles } = usePickFiles()
    return async onPicked => {
        const [picked] = await pickFiles({ sources, mimeTypes: ['image/*'], multiple: false })
        if (picked === undefined) return null
        onPicked?.()
        return prepareAvatarImage(picked, maxEdge)
    }
}

/** `picked` is a file of `pickFiles`, and does not work after this. */
export async function prepareAvatarImage(
    picked: PickedFile,
    maxEdge?: number
): Promise<PreparedAvatarImage> {
    try {
        return await reencodePicture(picked.file, picked.type, maxEdge)
    } catch (error) {
        if (error instanceof UserError) throw error
        // Not the original in its place: the server makes no thumbnail of it, and the circle would stay empty
        log.info('core.avatar-upload', 'a picture was not read', {
            type: picked.type,
            error: String(error),
        })
        throw new UserError('We could not read this picture. Select a JPEG or PNG file.')
    }
}

const EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg' } as const

/** The picture for `uploadFile`. `name` has no extension, such as `avatar`. */
export const avatarUploadFile = (image: PreparedAvatarImage, name: string): UploadFile =>
    image.asFile(`${name}.${EXTENSIONS[image.type]}`)
