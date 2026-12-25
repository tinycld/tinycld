import type { EventSources } from '@tinycld/core/client/lib/event-sources/types'

// A source for the host of another package, with no dependency on it
export default [
    {
        target: 'notestub',
        id: 'due',
        label: 'Shortcuts due',
        position: 2,
        load: () => import('./due-source'),
    },
] satisfies EventSources
