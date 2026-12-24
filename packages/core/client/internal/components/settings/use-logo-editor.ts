import { useIsMutating } from '@tanstack/react-query'
import {
    type NewPicture,
    useHeldPicture,
    usePictureEditor,
} from '@tinycld/core/client/internal/components/settings/picture/use-picture-editor'
import { hasCode, showRefusal } from '@tinycld/core/client/internal/lib/refusals'
import type { useOrgBranding } from '@tinycld/core/client/internal/lib/use-org-branding'
import {
    avatarUploadFile,
    type PickAvatarImageOptions,
    type PreparedAvatarImage,
    usePickAvatarImage,
} from '@tinycld/core/client/lib/avatar-upload'
import { isSessionEnd } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import type { UploadFile } from '@tinycld/core/client/lib/upload-file'
import { useFiles } from '@tinycld/core/client/lib/use-files'
import { UserError } from '@tinycld/core/client/lib/user-error'
import type { BrandingRow } from '@tinycld/core/shared/internal/lib/branding'
import { LOGO_MAX_BYTES } from '@tinycld/core/shared/internal/lib/logo-file'
import { serializeCrop } from '@tinycld/core/shared/lib/avatar'
import { useState } from 'react'

const LOGO = 'settings.logo'
const UPLOAD = `${LOGO}.upload`

// These messages of the server are for a developer
const REFUSALS = {
    rule_denied: 'You cannot change the logo.',
    invalid_row: 'The server did not take this logo.',
}

const REPLACED = {
    title: 'The logo changed',
    body: 'The logo was replaced or removed on another page. The new frame was not saved.',
}

const PICK: PickAvatarImageOptions = {
    sources: ['photoLibrary', 'documents'],
    // A PNG of 1024 px can have 4 MB, which is more than the field takes. One of 512 px has 1 MB at most.
    maxEdge: 512,
}

const uploadFileOf = (photo: PreparedAvatarImage): UploadFile => avatarUploadFile(photo, 'logo')

/** Refuses a logo that is too large for its field, before the user frames it. A device can write 16 bits for a color. */
export function withinLogoLimit(photo: PreparedAvatarImage | null): PreparedAvatarImage | null {
    if (photo === null || uploadFileOf(photo).size <= LOGO_MAX_BYTES) return photo
    photo.release()
    throw new UserError('This logo is larger than 2 MB. Select a smaller picture.')
}

interface LogoUpload extends NewPicture {
    /** Its id on the server, for the next try when only the save failed. */
    sent: { id: string | null }
}

/** The logo that is not saved. It keeps its picture, because the next try can need a new upload. */
function useFailedLogo() {
    const picture = useHeldPicture()
    const [failed, setFailed] = useState<LogoUpload | null>(null)
    return {
        hasFailed: failed !== null,
        keep: (upload: LogoUpload) => {
            if (picture.hold(upload.photo)) setFailed(upload)
        },
        forget: () => {
            picture.take()?.release()
            setFailed(null)
        },
        /** Null when a press before this one took it. The caller must release its picture. */
        take: () => {
            const isHere = picture.take() !== null
            setFailed(null)
            return isHere ? failed : null
        },
    }
}

type Branding = ReturnType<typeof useOrgBranding>

export type LogoEditorProps = Pick<Branding, 'branding' | 'save'>

export function useLogoEditor({ branding, save }: LogoEditorProps) {
    const { uploadFile } = useFiles()
    const failure = useFailedLogo()
    const pickAvatarImage = usePickAvatarImage(PICK)
    // Not `isPending`: a new view of the screen must also know of the upload
    const isUploading = useIsMutating({ mutationKey: [UPLOAD] }) > 0

    const change = useMutation({
        mutationKey: [`${LOGO}.change`],
        mutationFn: (patch: BrandingRow) => save(patch),
        onError: showRefusal(`${LOGO}.change`, REFUSALS),
    })

    const send = useMutation({
        mutationKey: [UPLOAD],
        // A second logo waits for the first one, so the last choice of the user stays
        scope: { id: UPLOAD },
        mutationFn: async ({ photo, crop, sent }: LogoUpload) => {
            sent.id ??= (await uploadFile(uploadFileOf(photo))).id
            // One write: with two, a visitor would see the new logo with the old crop
            await save({ logo: sent.id, logo_crop: serializeCrop(crop) })
        },
        onSuccess: (_data, { photo }) => {
            photo.release()
            failure.forget()
        },
        onError: (error, upload) => {
            showRefusal(UPLOAD, REFUSALS)(error)
            // Another user can be on the screen
            if (isSessionEnd(error)) {
                upload.photo.release()
                return
            }
            // The server deletes a file that no record has after a day, and then only a new upload helps
            if (hasCode('invalid_row')(error)) upload.sent.id = null
            failure.keep(upload)
        },
    })

    const editor = usePictureEditor({
        operation: LOGO,
        stored: { avatar: branding?.logo, avatar_crop: branding?.logo_crop },
        isUploading,
        pickPicture: async onPicked => withinLogoLimit(await pickAvatarImage(onPicked)),
        upload: picture => {
            failure.forget()
            send.mutate({ ...picture, sent: { id: null } })
        },
        changeCrop: logo_crop => change.mutate({ logo_crop }),
        replaced: REPLACED,
    })
    return {
        ...editor,
        canRemove: Boolean(branding?.logo) && !isUploading,
        canTryAgain: failure.hasFailed && !isUploading,
        tryAgain: () => {
            const upload = failure.take()
            if (upload) send.mutate(upload)
        },
        remove: () => {
            failure.forget()
            change.mutate({ logo: null, logo_crop: null })
        },
    }
}
