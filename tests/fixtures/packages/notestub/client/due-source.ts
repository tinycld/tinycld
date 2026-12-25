import type { EventSourceRange } from '@tinycld/core/client/lib/event-sources/types'
import { packageHref } from '@tinycld/core/client/lib/org-routes'

export function useEventSource({ start, end }: EventSourceRange) {
    const item = {
        id: 'note',
        title: 'A note is due',
        start: start.toISOString(),
        end: end.toISOString(),
        allDay: true,
        href: packageHref('notestub'),
    }
    return { items: [item], isLoading: false }
}
