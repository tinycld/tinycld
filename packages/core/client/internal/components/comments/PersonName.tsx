import { Avatar } from '@tinycld/core/client/components/Avatar'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { useRecord } from '@tinycld/core/client/lib/use-record'
import { useUsers } from '@tinycld/core/client/lib/use-users'
import {
    mentionText,
    partsOf,
    unknownPersonText,
} from '@tinycld/core/shared/internal/lib/comment-parts'
import { cleanName } from '@tinycld/core/shared/internal/lib/person-name'
import type { ReactNode } from 'react'
import { Text, View } from 'react-native'

interface PersonProps {
    /** Null for a visitor with no account. */
    userId: string | null
    /** The name that the comment has itself. */
    storedName: string | null
}

const NOBODY = 'Someone'

// The name of now wins. The row of a deleted person stays in `users` with the name, so that person shows as before. A
// public page has no user who can read `users`: there, the name in the comment is the only one.
const nameOfRow = (name: string | undefined, { storedName }: PersonProps) =>
    cleanName(name) || cleanName(storedName) || null

/** Shows the body of a comment, with the people in it. It works on a public page too. */
export function CommentText({ body }: { body: string }) {
    const parts = partsOf(body).map(({ text, mention, from }) =>
        mention === null ? (
            text
        ) : (
            <MentionName key={from} userId={mention.userId} storedName={mention.name} />
        )
    )
    return (
        <Text selectable className="text-sm text-foreground">
            {parts}
        </Text>
    )
}

function MentionName(props: PersonProps) {
    return useDb() === null ? (
        <MentionLabel name={props.storedName} />
    ) : (
        <LiveMentionName {...props} />
    )
}

function LiveMentionName(props: PersonProps) {
    const { record, isLoading } = useRecord(useUsers(), props.userId)
    if (record === undefined && !isLoading) return unknownPersonText(props.storedName)
    return <MentionLabel name={nameOfRow(record?.name, props)} />
}

/** It looks like a mention in the editor. It opens nothing, so it is no link. */
function MentionLabel({ name }: { name: string | null }) {
    return (
        <Text className="rounded bg-foreground/10 font-medium text-link">{mentionText(name)}</Text>
    )
}

type WithNameProps = PersonProps & { children: (name: string) => ReactNode }

/** Gives the name of the person to `children`, for the name of a button. */
export function WithPersonName(props: WithNameProps) {
    return useDb() === null ? (
        props.children(nameOfRow(undefined, props) ?? NOBODY)
    ) : (
        <WithLiveName {...props} />
    )
}

function WithLiveName({ children, ...props }: WithNameProps) {
    const { record } = useRecord(useUsers(), props.userId)
    return children(nameOfRow(record?.name, props) ?? NOBODY)
}

/** The picture and the name of the person who wrote a comment. */
export function CommentAuthorLine(props: PersonProps) {
    return useDb() === null ? (
        <AuthorLine user={{ name: nameOfRow(undefined, props) ?? NOBODY }} />
    ) : (
        <LiveAuthorLine {...props} />
    )
}

function LiveAuthorLine(props: PersonProps) {
    const { record } = useRecord(useUsers(), props.userId)
    const name = nameOfRow(record?.name, props) ?? NOBODY
    return <AuthorLine user={{ ...record, name }} />
}

function AuthorLine({ user }: { user: Parameters<typeof Avatar>[0]['user'] }) {
    return (
        <>
            <View aria-hidden>
                <Avatar user={user} size={24} />
            </View>
            <Text numberOfLines={1} className="shrink text-sm font-semibold text-foreground">
                {user.name}
            </Text>
        </>
    )
}
