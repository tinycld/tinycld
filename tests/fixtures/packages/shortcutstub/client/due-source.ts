import type { EventSourceRange } from '@tinycld/core/client/lib/event-sources/types'
import { packageHref } from '@tinycld/core/client/lib/org-routes'

export function useEventSource({ start, end }: EventSourceRange) {
    const item = {
        id: 'shelf',
        title: 'A shelf is due',
        start: start.toISOString(),
        end: end.toISOString(),
        allDay: true,
        href: packageHref('shortcutstub'),
    }
    return { items: [item], isLoading: false }
}
