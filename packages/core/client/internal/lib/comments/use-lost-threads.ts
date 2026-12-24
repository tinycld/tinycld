import { useThreadsWithReply } from '@tinycld/core/client/internal/lib/comments/draft-store'
import {
    type CommentDrawerGroup,
    threadIdsOf,
} from '@tinycld/core/client/internal/lib/comments/drawer-rows'
import { useState } from 'react'

interface Args {
    groups: readonly CommentDrawerGroup[]
    /** False while the comments load and after a failure: then no thread is there, and none is lost. */
    isReady: boolean
}

/**
 * The deleted threads to which the user writes a reply. A reply for another document has a draft too, so only a thread that
 * this drawer had before is a lost one.
 */
export function useLostThreads({ groups, isReady }: Args): string[] {
    const open = useThreadsWithReply()
    const [seen, setSeen] = useState<readonly string[]>([])
    if (open.length === 0) return []
    const there = new Set(threadIdsOf(groups))
    const isNew = (id: string) => there.has(id) && !seen.includes(id)
    if (open.some(isNew)) setSeen([...seen, ...open.filter(isNew)])
    return isReady ? open.filter(id => seen.includes(id) && !there.has(id)) : []
}
