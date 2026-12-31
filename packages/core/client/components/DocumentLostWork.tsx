import { Announcement } from '@tinycld/core/client/internal/components/Announcement'
import {
    LostWorkCard,
    lostWorkSentence,
} from '@tinycld/core/client/internal/components/LostWorkCard'
import { useSaid } from '@tinycld/core/client/internal/lib/use-said'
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
    const said = useSaid(lostWork === null ? '' : lostWorkSentence(lostWork, HEADING))
    return (
        <>
            <Card work={lostWork} openAgain={openAgain} />
            <Announcement {...said} />
        </>
    )
}

const HEADING = 'Your changes are not saved'

function Card({ work, openAgain }: { work: Room['lostWork']; openAgain: Room['openAgain'] }) {
    if (work === null) return null
    const { problem, isOfThisRoom, id } = work
    const canOpenAgain = isOfThisRoom && (problem === 'refused' || problem === 'too_large')
    return (
        <LostWorkCard
            key={id}
            work={work}
            heading={HEADING}
            from="page"
            onOpenAgain={canOpenAgain ? openAgain : null}
            // Changes of an earlier room stay until the user ends them
            canDismiss={!isOfThisRoom}
        />
    )
}
