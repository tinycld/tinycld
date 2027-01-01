import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Text, View } from 'react-native'
import type { ReportRun } from '../hooks/use-report-run'
import { REPORT_TAP_TARGET } from '../lib/tap-target'

// A run again that fails (Refresh, or a change of the data) keeps the figures shown, so this line says that they are old.
// A next page that fails has its own line at the end of the list.
export function ReportRefreshFailed({
    run,
    idPrefix = 'report',
}: {
    run: ReportRun
    /** Starts the test ids, as for the manual band. */
    idPrefix?: string
}) {
    if (!run.isRefreshFailed) return null
    return (
        <View
            testID={`${idPrefix}-refresh-failed`}
            role="alert"
            className="flex-row items-center gap-3 px-4 py-1"
        >
            <Text className="min-w-0 flex-1 text-sm text-danger">
                Could not refresh. These figures are from the last run.
            </Text>
            <Button
                testID={`${idPrefix}-refresh-retry`}
                variant="outline"
                style={{ minHeight: REPORT_TAP_TARGET }}
                isDisabled={run.isRefreshing === true}
                onPress={run.refresh}
            >
                <ButtonText>Retry</ButtonText>
            </Button>
        </View>
    )
}
