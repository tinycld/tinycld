import { eq } from '@tanstack/db'
import { useIsMutating } from '@tanstack/react-query'
import {
    type NewPicture,
    usePictureEditor,
} from '@tinycld/core/client/internal/components/settings/picture/use-picture-editor'
import { holdUser } from '@tinycld/core/client/internal/lib/hold-user'
import { showRefusal } from '@tinycld/core/client/internal/lib/refusals'
import { avatarUploadFile, usePickAvatarImage } from '@tinycld/core/client/lib/avatar-upload'
import { performMutations, useMutation } from '@tinycld/core/client/lib/mutations'
import { useFiles } from '@tinycld/core/client/lib/use-files'
import { useMyLiveQuery } from '@tinycld/core/client/lib/use-my-live-query'
import { useUsers } from '@tinycld/core/client/lib/use-users'
import { type AvatarColor, avatarTextsSchema, serializeCrop } from '@tinycld/core/shared/lib/avatar'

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

const AVATAR = 'settings.avatar'
const UPLOAD = `${AVATAR}.upload`

const REPLACED = {
    title: 'Your photo changed',
    body: 'You replaced or removed the photo on another page. The new frame was not saved.',
}

interface Upload extends NewPicture {
    letUserGo: () => Promise<void>
}

/** The changes of the avatar fields. Each one goes on when the user leaves the screen, and a failure is a message. */
export function useAvatarMutations(userId: string) {
    const users = useUsers()
    const { uploadFile } = useFiles()

    const change = useMutation({
        mutationKey: [`${AVATAR}.change`],
        mutationFn: function* ({ avatar, ...texts }: AvatarChange) {
            const checked = avatarTextsSchema.partial().parse(texts)
            yield users.update(userId, draft => {
                Object.assign(draft, checked)
                if (avatar !== undefined) draft.avatar = avatar
            })
        },
        onError: showRefusal(`${AVATAR}.change`, REFUSALS),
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
        upload: (picture: NewPicture) => {
            // From here and not from `mutationFn`: the user can leave the screen while the upload waits for its turn
            upload.mutate({ ...picture, letUserGo: holdUser(users, userId) })
        },
    }
}

interface AvatarChange {
    avatar?: null
    avatar_crop?: string | null
    avatar_color?: string
    avatar_emoji?: string | null
}

export function useAvatarEditor(profile: Profile) {
    const { change, upload } = useAvatarMutations(profile.id)
    const pickPicture = usePickAvatarImage()
    // Not `isPending`: a new view of the screen must also know of the upload
    const isUploading = useIsMutating({ mutationKey: [UPLOAD] }) > 0
    const editor = usePictureEditor({
        operation: AVATAR,
        stored: profile,
        isUploading,
        pickPicture,
        upload,
        changeCrop: avatar_crop => change({ avatar_crop }),
        replaced: REPLACED,
    })
    return {
        ...editor,
        canRemove: Boolean(profile.avatar || profile.avatar_emoji) && !isUploading,
        remove: () => change({ avatar: null, avatar_crop: null, avatar_emoji: null }),
        pickEmoji: (emoji: string) => change({ avatar_emoji: emoji }),
        pickColor: (color: AvatarColor) => change({ avatar_color: color }),
    }
}
