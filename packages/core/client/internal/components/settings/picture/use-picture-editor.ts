// What the photo of a user and the logo of the organization have in common: the choice of a file, and the dialog that
// frames it.
import {
    type PickPhoto,
    usePhotoPick,
} from '@tinycld/core/client/internal/components/settings/picture/use-photo-pick'
import { useDialogs } from '@tinycld/core/client/internal/components/settings/use-dialogs'
import { showErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import type { PreparedAvatarImage } from '@tinycld/core/client/lib/avatar-upload'
import { type AvatarFile, useAvatarUrl } from '@tinycld/core/client/lib/use-avatar-url'
import {
    type CropRect,
    DEFAULT_CROP,
    parseCrop,
    serializeCrop,
} from '@tinycld/core/shared/lib/avatar'
import { useEffect, useRef } from 'react'

/** Holds one new picture. It is released when another one takes its place, and when the screen goes away. */
export function useHeldPicture() {
    const picture = useRef<PreparedAvatarImage | null>(null)
    const isGone = useRef(false)
    useEffect(() => {
        isGone.current = false
        return () => {
            isGone.current = true
            picture.current?.release()
            picture.current = null
        }
    }, [])
    return {
        /** Gives false, and releases the picture, when the screen is gone. */
        hold: (next: PreparedAvatarImage) => {
            picture.current?.release()
            picture.current = isGone.current ? null : next
            if (isGone.current) next.release()
            return !isGone.current
        },
        /** The caller must release what it takes. */
        take: () => {
            const taken = picture.current
            picture.current = null
            return taken
        },
    }
}

export interface FramedPicture {
    uri: string
    crop: CropRect
    /** The id of the stored picture. A new picture has none. */
    file?: string | null
}

export interface NewPicture {
    photo: PreparedAvatarImage
    crop: CropRect
}

interface PictureEditorOptions {
    /** The start of the names in the log, such as `settings.avatar`. */
    operation: string
    /** The picture that the record has now. */
    stored: AvatarFile
    isUploading: boolean
    pickPicture: PickPhoto
    /** It must release the picture. */
    upload: (picture: NewPicture) => void
    /** Saves another frame of the stored picture. It gets the text of `serializeCrop`. */
    changeCrop: (crop: string) => void
    /** The message when another page replaced the picture while the dialog was open. */
    replaced: { title: string; body: string }
}

export function usePictureEditor({
    operation,
    stored,
    isUploading,
    pickPicture,
    upload,
    changeCrop,
    replaced,
}: PictureEditorOptions) {
    const { dialog, open, close } = useDialogs<'new' | 'stored', FramedPicture>('new')
    const newPicture = useHeldPicture()
    const picture = useAvatarUrl(stored)

    const pick = usePhotoPick(`${operation}.pick`, photo => {
        if (newPicture.hold(photo)) open('new', { uri: photo.uri, crop: DEFAULT_CROP })
    })

    const closeDialog = () => {
        newPicture.take()?.release()
        close()
    }
    const saveStoredCrop = (crop: CropRect) => {
        // Another page can replace the picture while the dialog is open, and this frame is not for the new one
        if (dialog.row?.file === stored.avatar) changeCrop(serializeCrop(crop))
        else showErrorNotice({ ...replaced, operation: `${operation}.reposition` })
    }
    const saveCrop = (crop: CropRect) => {
        const photo = newPicture.take()
        if (photo) upload({ photo, crop })
        // A second press of Save can come before the dialog goes, and the picture is taken then
        else if (dialog.kind === 'stored') saveStoredCrop(crop)
        close()
    }
    return {
        isReading: pick.isReading,
        isUploading,
        dialog,
        closeDialog,
        saveCrop,
        canReposition: picture !== undefined && !isUploading,
        pick: () => pick.start(pickPicture),
        reposition: () => {
            if (picture === undefined) return
            const { avatar: file, avatar_crop } = stored
            open('stored', { uri: picture.sourceUrl, crop: parseCrop(avatar_crop), file })
        },
    }
}

export type PictureEditor = ReturnType<typeof usePictureEditor>
