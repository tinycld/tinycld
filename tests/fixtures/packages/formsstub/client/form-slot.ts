// The entry of the slot `core.formHosts`. It stays small: the app loads it before a form shows.
import type { FormHostContribution } from '@tinycld/core/client/lib/forms/host-ui'
import { orderHost, widgetHost } from '../shared/hosts'

const contribution: FormHostContribution = {
    hosts: [widgetHost, orderHost],
    ui: () => import('./form-ui'),
}

export default contribution
