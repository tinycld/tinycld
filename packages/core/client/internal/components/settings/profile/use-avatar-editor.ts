import { eq } from '@tanstack/db'
import { useIsMutating } from '@tanstack/react-query'
import { useDialogs } from '@tinycld/core/client/internal/components/settings/use-dialogs'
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

/** The changes of the avatar fields. Each one goes on when the user leaves the screen, and a failure is a message. */
function useAvatarMutations(userId: string) {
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
        mutationFn: async ({ photo, crop }: { photo: PreparedAvatarImage; crop: CropRect }) => {
            // The user can leave the screen before the upload ends
            const release = holdUser(users, userId)
            try {
                const { id } = await uploadFile(avatarUploadFile(photo, 'avatar'))
                // One write: with two, another page would show the new photo with the old crop
                await performMutations(function* () {
                    // Not before the server has it: until then it gives no thumbnail of the file, and the circle would
                    // keep the initials
                    yield users.update(userId, { optimistic: false }, draft => {
                        draft.avatar = id
                        draft.avatar_crop = serializeCrop(crop)
                    })
                })
            } finally {
                await release()
            }
        },
        onError: showRefusal(UPLOAD, REFUSALS),
        onSettled: (_data, _error, { photo }) => photo.release(),
    })
    return { change: change.mutate, upload: upload.mutate }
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

interface FramedPicture {
    uri: string
    crop: CropRect
}

export function useAvatarEditor(profile: Profile) {
    const { change, upload } = useAvatarMutations(profile.id)
    const { dialog, open, close } = useDialogs<'new' | 'stored', FramedPicture>('new')
    const newPhoto = useNewPhoto()
    const pickAvatarImage = usePickAvatarImage()
    const stored = useAvatarUrl(profile)
    // Not `isPending`: a new view of the screen must also know of the upload
    const isUploading = useIsMutating({ mutationKey: [UPLOAD] }) > 0

    const pick = useMutation({
        mutationKey: ['settings.avatar.pick'],
        mutationFn: (picking: ReturnType<typeof pickAvatarImage>) => picking,
        onSuccess: photo => {
            if (photo && newPhoto.hold(photo)) open('new', { uri: photo.uri, crop: DEFAULT_CROP })
        },
    })

    const closeDialog = () => {
        newPhoto.take()?.release()
        close()
    }
    const saveCrop = (crop: CropRect) => {
        const photo = newPhoto.take()
        if (photo) upload({ photo, crop })
        else change({ avatar_crop: serializeCrop(crop) })
        close()
    }
    return {
        isUploading,
        dialog,
        closeDialog,
        saveCrop,
        canReposition: stored !== undefined && !isUploading,
        canRemove: Boolean(profile.avatar || profile.avatar_emoji) && !isUploading,
        // The picker must open in the press itself
        pickPhoto: () => pick.mutate(pickAvatarImage()),
        reposition: () => {
            if (stored) {
                open('stored', { uri: stored.sourceUrl, crop: parseCrop(profile.avatar_crop) })
            }
        },
        remove: () => change({ avatar: null, avatar_crop: null, avatar_emoji: null }),
        pickEmoji: (emoji: string) => change({ avatar_emoji: emoji }),
        pickColor: (color: AvatarColor) => change({ avatar_color: color }),
    }
}
