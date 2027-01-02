import { db, hooks, rpc } from 'ferrobase:server'
import { provideAutomation } from '@tinycld/core/server/automation/registry'
import type { AutomationDefinitions } from '@tinycld/core/shared/lib/automation/types'
import { shape } from './shape'

const GIZMOS = 'automationstub/gizmos'

const definitions: AutomationDefinitions = {
    triggers: [
        {
            id: 'gizmo-added',
            label: 'A gizmo is added',
            collection: GIZMOS,
            on: 'create',
            // The schema has a read rule for the note. A personal rule sees it only when its owner may read it
            fields: ['title', 'private_note'],
        },
        {
            id: 'gizmo-renamed',
            label: 'A gizmo gets another title',
            collection: GIZMOS,
            on: 'update',
            watch: ['title'],
            fields: ['title'],
        },
        {
            id: 'gizmo-deleted',
            label: 'A gizmo is deleted',
            collection: GIZMOS,
            on: 'delete',
            fields: ['title', 'private_note'],
        },
        {
            id: 'gizmo-paired',
            label: 'A gizmo gets a twin',
            collection: GIZMOS,
            on: 'update',
            watch: ['twin'],
            // A condition picks the twin among the gizmos that are not shared
            fields: ['title', { key: 'twin', label: 'Twin', relationMatch: { shared: false } }],
        },
    ],
    actions: [
        {
            id: 'add-gizmo',
            label: 'Add a gizmo',
            kind: 'record-op',
            collection: GIZMOS,
            op: { type: 'create', set: { title: { param: 'title' }, owner: { param: 'owner' } } },
            params: [
                { key: 'title', field: 'title' },
                { key: 'owner', field: 'owner' },
            ],
        },
        {
            id: 'rename-gizmo',
            label: 'Rename the gizmo',
            kind: 'native',
            params: [{ key: 'title', type: 'text', required: true }],
        },
        {
            id: 'follow-gizmo',
            label: 'Follow a gizmo',
            kind: 'native',
            params: [
                {
                    key: 'gizmo',
                    label: 'Gizmo',
                    type: 'relation',
                    relationTarget: GIZMOS,
                    relationMatch: { shared: false },
                },
            ],
        },
    ],
}

const isId = (value: unknown) => typeof value === 'string'

provideAutomation('automationstub', definitions, {
    server: { db, hooks, rpc },
    schema: shape,
    triggers: {
        // The two other triggers belong to the user in the field `owner`
        'gizmo-added': {
            ownerFields: ['watcher'],
            owners: ({ owner, watcher }) => [owner, watcher].filter(isId),
        },
    },
    actions: {
        // The create rule of the collection says for whom a user may add a gizmo
        'add-gizmo': { mayUseRecord: { owner: async () => true } },
        // Core asked first that the owner of the rule reads the gizmo. Nothing to do here
        'follow-gizmo': { run: async () => {}, mayUseRecord: { gizmo: async () => true } },
        'rename-gizmo': {
            async run({ params: { title = '' }, trigger, record, write, skip }) {
                if (record === null || trigger.collection !== GIZMOS) {
                    return skip('There is no gizmo.')
                }
                if (record.title === title) return skip('The gizmo has this title.')
                // `write` has the rules of the owner of the rule, so the update rule of the collection decides
                await write(tx => tx.update(GIZMOS, record.id, { title }))
            },
        },
    },
    sendGuards: {
        [GIZMOS]: ({ title }) => (title === 'automatic' ? 'A machine made this gizmo.' : null),
    },
    recordLabels: { [GIZMOS]: ({ title }) => `gizmo ${title}` },
})
