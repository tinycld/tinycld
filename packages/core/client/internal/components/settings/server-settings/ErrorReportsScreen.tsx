import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { OperatorGate } from '@tinycld/core/client/internal/components/settings/OperatorGate'
import { ERROR_REPORT_FIELDS } from '@tinycld/core/client/internal/components/settings/server-settings/error-report-fields'
import { ServerSettingsGroup } from '@tinycld/core/client/internal/components/settings/server-settings/ServerSettingsGroup'

const WHAT_TO_KNOW =
    'Each visitor of this server can read the DSN. The configuration of the server must also permit the address of the DSN in http.csp. The app cannot set that.'

/** Where the app sends its errors. */
export function ErrorReportsScreen() {
    return (
        <CoreSettingsScreen
            id="system-error-reports"
            title="Error reports"
            help="core:error-reports"
        >
            <OperatorGate groups={['settings:pkg.core', 'secrets:pkg.core']}>
                <ServerSettingsGroup
                    title="Sentry"
                    lead={WHAT_TO_KNOW}
                    name="error-reports"
                    fields={ERROR_REPORT_FIELDS}
                />
            </OperatorGate>
        </CoreSettingsScreen>
    )
}
