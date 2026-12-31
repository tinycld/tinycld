import { useAnnouncement } from '@tinycld/core/client/internal/lib/use-announcement'
import { useEffect, useRef } from 'react'

/**
 * Says each new text of a part to a screen reader. iOS has no live regions, so the text goes there as an announcement.
 * Render `<Announcement {...announcement} />` with the result, also while there is no text.
 */
export function useSaid(text: string) {
    const { announcement, announce } = useAnnouncement()
    const said = useRef('')
    useEffect(() => {
        if (said.current === text) return
        said.current = text
        announce(text)
    })
    return announcement
}
