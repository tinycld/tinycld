import { DocumentTitle } from '@tinycld/core/client/components/DocumentTitle'
import { View } from 'react-native'
import { MessageBody } from './MessageBody'
import { ReportHeader } from './ReportHeader'
import { LoadingBody } from './ReportStates'

export const NOT_INSTALLED = 'This kind of report is not installed'

interface ReportFrameProps {
    title: string
    /** `host-failed`: core has no entry of the package of the report, and `onRetry` loads it again. */
    state: 'loading' | 'error' | 'host-failed' | 'no-access' | 'unknown-source'
    onBack: () => void
    backLabel?: string
    onRetry?: () => void
}

/** The frame while the catalog of the sources is not there. */
export function catalogFrameState(catalog: { isError: boolean }): ReportFrameProps['state'] {
    return catalog.isError ? 'error' : 'loading'
}

/** The button of a report whose package gave core no entry. */
export const hostRetry = (onPress: (() => void) | undefined) =>
    onPress ? { label: 'Try again', testID: 'report-host-retry', onPress } : null

/** The report screen before its record or catalog is ready, or when it cannot be shown. */
export function ReportFrame({ title, state, onBack, backLabel, onRetry }: ReportFrameProps) {
    const retry = onRetry ? { label: 'Retry', testID: 'report-retry', onPress: onRetry } : null
    return (
        <View testID="report-screen" className="flex-1 bg-background">
            <DocumentTitle title={title} pkg="Reports" />
            <ReportHeader title={title} onBack={onBack} backLabel={backLabel} actions={[]} />
            <LoadingBody isVisible={state === 'loading'} />
            <MessageBody
                isVisible={state === 'error'}
                testID="report-error"
                message="Could not load this report"
                action={retry}
            />
            <MessageBody
                isVisible={state === 'host-failed'}
                testID="report-host-error"
                message="Could not load this report"
                action={hostRetry(onRetry)}
            />
            <MessageBody
                isVisible={state === 'no-access'}
                testID="report-no-access"
                message="You no longer have access to this report"
            />
            <MessageBody
                isVisible={state === 'unknown-source'}
                testID="report-unknown-source"
                message={NOT_INSTALLED}
            />
        </View>
    )
}
