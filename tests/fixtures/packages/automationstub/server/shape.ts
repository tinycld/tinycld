import type { SchemaShape } from '@tinycld/core/server/automation/registry'

/** The fields that the rules use. Server code cannot import the value of `schema.ts`, so a test compares the two. */
export const shape: SchemaShape = {
    'automationstub/gizmos': {
        fields: {
            title: { type: 'text' },
            private_note: { type: 'text', hasReadRule: true },
            owner: { type: 'relation', target: 'users' },
            watcher: { type: 'relation', target: 'users' },
            shared: { type: 'boolean' },
            twin: { type: 'relation', target: 'automationstub/gizmos' },
        },
    },
    users: { fields: { name: { type: 'text' } } },
}
