import type { SetupStep } from '@tinycld/core/client/lib/setup/types'

export default {
    id: 'feeding',
    label: 'Feeding',
    // After the Apps step, where the owner accepts the terms
    order: 'a1V',
    load: () => import('./FeedingStep'),
} satisfies SetupStep
