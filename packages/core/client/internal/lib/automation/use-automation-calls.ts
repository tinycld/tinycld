import type { Connection } from '@ferrobase/client'
import { useFerrobase } from '@ferrobase/client/react'
import type { Rpc } from '@tinycld/core/ferrobase-rpc'
import type {
    DryRunRequest,
    DryRunResponse,
} from '@tinycld/core/shared/internal/lib/automation/api'
import { parseRefSafe } from '@tinycld/core/shared/internal/lib/automation/helpers'

/** Each package with a trigger has this function. Core cannot name them, so no generated type has it. */
type DryRunRpc = Record<
    `${string}.automationDryRun`,
    { args: DryRunRequest; result: DryRunResponse }
>

/** The functions of the server for the rules. */
export function useAutomationCalls() {
    const { connection } = useFerrobase()
    // The app has one type of connection, which knows no function
    const core = connection as Connection<Rpc>
    const packages = connection as Connection<DryRunRpc>
    return {
        catalog: () => core.call('core.automationCatalog', null),
        run: (ruleId: string) => core.call('core.automationRun', { ruleId }),
        /** The history gets a new run, also for a record that is gone: that run says it. */
        runAgain: (given: { ruleId: string; recordId: string }) =>
            core.call('core.automationRetry', given),
        /** The package of the trigger reads the records. */
        dryRun: (request: DryRunRequest) =>
            packages.call(`${parseRefSafe(request.trigger).pkg}.automationDryRun`, request),
    }
}
