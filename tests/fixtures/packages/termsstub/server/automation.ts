import { db, hooks, rpc } from 'ferrobase:server'
import { provideAutomation } from '@tinycld/core/server/automation/registry'
import type { AutomationDefinitions } from '@tinycld/core/shared/lib/automation/types'

const FEEDINGS = 'termsstub/feedings'

const definitions: AutomationDefinitions = {
    triggers: [
        {
            id: 'feeding-added',
            label: 'The stub is fed',
            collection: FEEDINGS,
            on: 'create',
            fields: ['food'],
        },
    ],
    actions: [
        {
            id: 'feed',
            label: 'Feed the stub',
            kind: 'record-op',
            collection: FEEDINGS,
            op: { type: 'create', set: { food: { param: 'food' }, owner: { param: 'owner' } } },
            params: [
                { key: 'food', field: 'food' },
                { key: 'owner', field: 'owner' },
            ],
        },
    ],
}

provideAutomation('termsstub', definitions, {
    server: { db, hooks, rpc },
    schema: {
        [FEEDINGS]: {
            fields: { food: { type: 'text' }, owner: { type: 'relation', target: 'users' } },
        },
        users: { fields: { name: { type: 'text' } } },
    },
    // The create rule of the collection says for whom a user may feed the stub
    actions: { feed: { mayUseRecord: { owner: async () => true } } },
})
