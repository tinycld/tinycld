import { showRefusal } from '@tinycld/core/client/internal/lib/refusals'
import type { PreparedAvatarImage } from '@tinycld/core/client/lib/avatar-upload'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useRef, useState } from 'react'

/** `pickAvatarImage` of `usePickAvatarImage`. */
type PickPhoto = (onPicked: () => void) => Promise<PreparedAvatarImage | null>

interface Pick {
    turn: number
    picking: ReturnType<PickPhoto>
}

const PICK = 'settings.avatar.pick'

/** The choice of a photo. `onPhoto` must release what it gets. A photo that no `onPhoto` gets is released here. */
export function usePhotoPick(onPhoto: (photo: PreparedAvatarImage) => void) {
    const started = useRef(0)
    const shown = useRef(0)
    const [reading, setReading] = useState<number | null>(null)

    const pick = useMutation({
        mutationKey: [PICK],
        mutationFn: ({ picking }: Pick) => picking,
        onSuccess: (photo, { turn }) => {
            if (photo === null) return
            // A large photo can come after one that the user chose later
            if (turn < shown.current) {
                photo.release()
                return
            }
            shown.current = turn
            onPhoto(photo)
        },
        // Not the message of `useMutation`: with no connection, it says that a change was not saved
        onError: showRefusal(PICK, {}),
        onSettled: (_photo, error, { turn, picking }) => {
            setReading(current => (current === turn ? null : current))
            // After a change of the user, the mutation fails and its photo is there
            if (error) picking.then(photo => photo?.release()).catch(() => {})
        },
    })
    return {
        /** True from the choice of the file until the photo is ready. */
        isReading: reading !== null,
        /** Call it from the press: a browser opens the picker only then. */
        start: (pickPhoto: PickPhoto) => {
            started.current += 1
            const turn = started.current
            pick.mutate({ turn, picking: pickPhoto(() => setReading(turn)) })
        },
    }
}
