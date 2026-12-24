import type { SetupStep } from '@tinycld/core/client/lib/setup/types'

export default {
    id: 'bad',
    label: 'Bad step',
    // Between Organization and Apps, so a spec sees that the setup goes on after it
    order: 'a0V',
    load: () => import('./BadStep'),
} satisfies SetupStep
