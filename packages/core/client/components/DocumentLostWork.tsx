import { LostWorkCard } from '@tinycld/core/client/internal/components/LostWorkCard'
import type { DocumentRoom } from '@tinycld/core/client/lib/realtime/types'

type Room = Pick<DocumentRoom, 'lostWork' | 'openAgain'>

/**
 * What a person can do with changes of a live document that the server does not take: "Save a copy", and "Open again"
 * where the changes can never go out. It is empty while the server takes each change. Each page with a live document
 * has it, beside `DocumentStatus`, which says nothing while this speaks of the changes of the room.
 *
 *     <DocumentLostWork room={useDocumentRoom(page.body, { title: page.title, getCopy })} />
 */
export function DocumentLostWork({ room }: { room: Room }) {
    const { lostWork, openAgain } = room
    if (lostWork === null) return null
    const { problem, isOfThisRoom, id } = lostWork
    const canOpenAgain = isOfThisRoom && (problem === 'refused' || problem === 'too_large')
    return (
        <LostWorkCard
            key={id}
            work={lostWork}
            heading="Your changes are not saved"
            from="page"
            onOpenAgain={canOpenAgain ? openAgain : null}
            // Changes of an earlier room stay until the user ends them
            canDismiss={!isOfThisRoom}
        />
    )
}
