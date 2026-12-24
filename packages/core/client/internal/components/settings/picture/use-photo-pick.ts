import { showRefusal } from '@tinycld/core/client/internal/lib/refusals'
import type { PreparedAvatarImage } from '@tinycld/core/client/lib/avatar-upload'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useReadCommittedUrl } from '@tinycld/core/client/lib/use-url'
import { useRef, useState } from 'react'

/** `pickAvatarImage` of `usePickAvatarImage`. */
export type PickPhoto = (onPicked: () => void) => Promise<PreparedAvatarImage | null>

interface Pick {
    turn: number
    /** The path of the page at the press. */
    from: string | undefined
    picking: ReturnType<PickPhoto>
}

/**
 * The choice of a photo or a logo. `operation` is its name in the log. `onPhoto` must release what it gets. A photo that
 * no `onPhoto` gets is released here.
 */
export function usePhotoPick(operation: string, onPhoto: (photo: PreparedAvatarImage) => void) {
    const started = useRef(0)
    const shown = useRef(0)
    const [reading, setReading] = useState<number | null>(null)
    const readUrl = useReadCommittedUrl()

    const pick = useMutation({
        mutationKey: [operation],
        mutationFn: ({ picking }: Pick) => picking,
        onSuccess: (photo, { turn, from }) => {
            if (photo === null) return
            // On native the page stays mounted below the next one, and its dialog would open above that page
            const hasLeft = readUrl()?.pathname !== from
            // A large photo can come after one that the user chose later
            if (hasLeft || turn < shown.current) {
                photo.release()
                return
            }
            shown.current = turn
            onPhoto(photo)
        },
        // Not the message of `useMutation`: with no connection, it says that a change was not saved
        onError: showRefusal(operation, {}),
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
            const from = readUrl()?.pathname
            pick.mutate({ turn, from, picking: pickPhoto(() => setReading(turn)) })
        },
    }
}
