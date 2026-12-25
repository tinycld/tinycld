import type { EventSources } from '@tinycld/core/client/lib/event-sources/types'

// The package is its own host. `shortcutstub` has a source with the same id.
export default [
    {
        target: 'notestub',
        id: 'due',
        label: 'Notes due',
        position: 1,
        load: () => import('./due-source'),
    },
] satisfies EventSources
