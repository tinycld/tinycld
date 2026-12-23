import { AvatarStack } from '@tinycld/core/client/components/AvatarStack'
import { isSamePerson, peopleOf, personOf } from '@tinycld/core/client/internal/lib/presence-people'
import { useRemoteAwareness } from '@tinycld/core/client/lib/realtime/use-remote-awareness'
import type { Awareness } from 'y-protocols/awareness'

interface PresenceAvatarsProps {
    awareness: Awareness | null
    /** The others are a "+N". */
    max?: number
    size?: number
}

const PEOPLE = { parse: personOf, equals: isSamePerson }

/** The other people who have the same document open. It takes each room whose clients say who they are. */
export function PresenceAvatars({ awareness, max = 4, size = 24 }: PresenceAvatarsProps) {
    const people = peopleOf(useRemoteAwareness(awareness, PEOPLE))
    const items = people.map(({ id, name, color }) => ({ key: id, user: { id, name }, color }))
    return <AvatarStack items={items} max={max} size={size} ring="background" />
}
