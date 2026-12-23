import { eq } from '@tanstack/db'
import { useIsMutating } from '@tanstack/react-query'
import { usePhotoPick } from '@tinycld/core/client/internal/components/settings/profile/use-photo-pick'
import { useDialogs } from '@tinycld/core/client/internal/components/settings/use-dialogs'
import { showErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { holdUser } from '@tinycld/core/client/internal/lib/hold-user'
import { showRefusal } from '@tinycld/core/client/internal/lib/refusals'
import {
    avatarUploadFile,
    type PreparedAvatarImage,
    usePickAvatarImage,
} from '@tinycld/core/client/lib/avatar-upload'
import { performMutations, useMutation } from '@tinycld/core/client/lib/mutations'
import { useAvatarUrl } from '@tinycld/core/client/lib/use-avatar-url'
import { useFiles } from '@tinycld/core/client/lib/use-files'
import { useMyLiveQuery } from '@tinycld/core/client/lib/use-my-live-query'
import { useUsers } from '@tinycld/core/client/lib/use-users'
import {
    type AvatarColor,
    avatarTextsSchema,
    type CropRect,
    DEFAULT_CROP,
    parseCrop,
    serializeCrop,
} from '@tinycld/core/shared/lib/avatar'
import { useEffect, useRef } from 'react'

/** The row of the signed-in user, live. The session has only the name and the email. */
export function useProfile() {
    const users = useUsers()
    const { data, isReady, isLoadingError, isCrashed } = useMyLiveQuery(
        (q, { userId }) => q.from({ user: users }).where(({ user }) => eq(user.id, userId)),
        { queryKey: ['profile'] }
    )
    return { profile: data?.[0], isReady, isError: isLoadingError || isCrashed }
}

export type Profile = NonNullable<ReturnType<typeof useProfile>['profile']>

// The message of the rule is for a developer
const REFUSALS = { rule_denied: 'You cannot change this avatar.' }

const UPLOAD = 'settings.avatar.upload'

const REPLACED = {
    title: 'Your photo changed',
    body: 'You replaced or removed the photo on another page. The new frame was not saved.',
    operation: 'settings.avatar.reposition',
}

interface Upload {
    photo: PreparedAvatarImage
    crop: CropRect
    letUserGo: () => Promise<void>
}

/** The changes of the avatar fields. Each one goes on when the user leaves the screen, and a failure is a message. */
export function useAvatarMutations(userId: string) {
    const users = useUsers()
    const { uploadFile } = useFiles()

    const change = useMutation({
        mutationKey: ['settings.avatar.change'],
        mutationFn: function* ({ avatar, ...texts }: AvatarChange) {
            const checked = avatarTextsSchema.partial().parse(texts)
            yield users.update(userId, draft => {
                Object.assign(draft, checked)
                if (avatar !== undefined) draft.avatar = avatar
            })
        },
        onError: showRefusal('settings.avatar.change', REFUSALS),
    })

    const upload = useMutation({
        mutationKey: [UPLOAD],
        // A second photo waits for the first one, so the last choice of the user stays
        scope: { id: UPLOAD },
        mutationFn: async ({ photo, crop }: Upload) => {
            const { id } = await uploadFile(avatarUploadFile(photo, 'avatar'))
            // One write: with two, another page would show the new photo with the old crop
            await performMutations(function* () {
                // Not before the server has it: until then it gives no thumbnail of the file, and the circle would keep
                // the initials
                yield users.update(userId, { optimistic: false }, draft => {
                    draft.avatar = id
                    draft.avatar_crop = serializeCrop(crop)
                })
            })
        },
        onError: showRefusal(UPLOAD, REFUSALS),
        onSettled: (_data, _error, { photo, letUserGo }) => {
            photo.release()
            return letUserGo()
        },
    })
    return {
        change: change.mutate,
        upload: (values: Omit<Upload, 'letUserGo'>) => {
            // From here and not from `mutationFn`: the user can leave the screen while the upload waits for its turn
            upload.mutate({ ...values, letUserGo: holdUser(users, userId) })
        },
    }
}

interface AvatarChange {
    avatar?: null
    avatar_crop?: string | null
    avatar_color?: string
    avatar_emoji?: string | null
}

/** The new photo of the open dialog. It is released when nothing uses it, also when the screen goes away. */
function useNewPhoto() {
    const photo = useRef<PreparedAvatarImage | null>(null)
    const isGone = useRef(false)
    useEffect(() => {
        isGone.current = false
        return () => {
            isGone.current = true
            photo.current?.release()
            photo.current = null
        }
    }, [])
    return {
        /** Gives false when the screen went away while the user chose the photo. */
        hold: (next: PreparedAvatarImage) => {
            photo.current?.release()
            photo.current = isGone.current ? null : next
            if (isGone.current) next.release()
            return !isGone.current
        },
        /** The caller must release what it takes. */
        take: () => {
            const taken = photo.current
            photo.current = null
            return taken
        },
    }
}

export interface FramedPicture {
    uri: string
    crop: CropRect
    /** The id of the stored photo. A new photo has none. */
    file?: string | null
}

export function useAvatarEditor(profile: Profile) {
    const { change, upload } = useAvatarMutations(profile.id)
    const { dialog, open, close } = useDialogs<'new' | 'stored', FramedPicture>('new')
    const newPhoto = useNewPhoto()
    const pickAvatarImage = usePickAvatarImage()
    const stored = useAvatarUrl(profile)
    // Not `isPending`: a new view of the screen must also know of the upload
    const isUploading = useIsMutating({ mutationKey: [UPLOAD] }) > 0

    const pick = usePhotoPick(photo => {
        if (newPhoto.hold(photo)) open('new', { uri: photo.uri, crop: DEFAULT_CROP })
    })

    const closeDialog = () => {
        newPhoto.take()?.release()
        close()
    }
    const saveStoredCrop = (crop: CropRect) => {
        // Another page can replace the photo while the dialog is open, and this frame is not for the new one
        if (dialog.row?.file === profile.avatar) change({ avatar_crop: serializeCrop(crop) })
        else showErrorNotice(REPLACED)
    }
    const saveCrop = (crop: CropRect) => {
        const photo = newPhoto.take()
        if (photo) upload({ photo, crop })
        // A second press of Save can come before the dialog goes, and the photo is taken then
        else if (dialog.kind === 'stored') saveStoredCrop(crop)
        close()
    }
    return {
        isReading: pick.isReading,
        isUploading,
        dialog,
        closeDialog,
        saveCrop,
        canReposition: stored !== undefined && !isUploading,
        canRemove: Boolean(profile.avatar || profile.avatar_emoji) && !isUploading,
        pickPhoto: () => pick.start(pickAvatarImage),
        reposition: () => {
            if (stored === undefined) return
            const { avatar: file, avatar_crop } = profile
            open('stored', { uri: stored.sourceUrl, crop: parseCrop(avatar_crop), file })
        },
        remove: () => change({ avatar: null, avatar_crop: null, avatar_emoji: null }),
        pickEmoji: (emoji: string) => change({ avatar_emoji: emoji }),
        pickColor: (color: AvatarColor) => change({ avatar_color: color }),
    }
}
