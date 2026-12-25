import { inArray } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { MarkdownRenderer } from '@tinycld/core/client/components/MarkdownRenderer'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { useUsers } from '@tinycld/core/client/lib/use-users'
import { mentionsAsMarkdown, parseMentions } from '@tinycld/core/shared/lib/comments'
import type { ComponentProps } from 'react'

/** The most values of one `in` of the server. The people after it have the name of their token. */
const MOST_NAMES = 100

type CommentMarkdownProps = ComponentProps<typeof MarkdownRenderer>

/**
 * Shows a Markdown body with the people in it, for a package whose comments or descriptions are Markdown. It takes the
 * props of `MarkdownRenderer`, and works on a public page too.
 */
export function CommentMarkdown(props: CommentMarkdownProps) {
    return useDb() === null ? (
        <Body {...props} body={mentionsAsMarkdown(props.body, () => undefined)} />
    ) : (
        <LiveBody {...props} />
    )
}

function LiveBody({ body, ...props }: CommentMarkdownProps) {
    const users = useUsers()
    const ids = parseMentions(body)
        .map(({ userId }) => userId)
        .slice(0, MOST_NAMES)
    const { data, isReady } = useLiveQuery({
        queryKey: ['mentioned-people', ...ids],
        query: q =>
            ids.length === 0
                ? null
                : q.from({ user: users }).where(({ user }) => inArray(user.id, ids)),
    })
    const names = new Map(data?.map(({ id, name }) => [id, name ?? '']))
    const isKnown = isReady && data !== undefined
    const nameOf = (id: string) => names.get(id) ?? (isKnown && ids.includes(id) ? null : undefined)
    return <Body {...props} body={mentionsAsMarkdown(body, nameOf)} />
}

/** The text is of a user, so it has nothing of the help. */
function Body(props: CommentMarkdownProps) {
    return (
        <MarkdownRenderer
            purpose="compact"
            translateModifierKeys={false}
            shortcutTableHeuristic={false}
            {...props}
        />
    )
}
