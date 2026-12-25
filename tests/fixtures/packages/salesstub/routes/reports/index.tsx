import { PageHeading } from '@tinycld/core/client/components/PageHeading'
import { View } from 'react-native'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

/** The screen of the package where Back ends from one of its reports. */
export default function SalesStubReports() {
    return (
        <View testID="salesstub-reports" className="flex-1 bg-background p-4">
            <PageHeading className="text-lg font-semibold text-foreground">
                Stub hosted reports
            </PageHeading>
        </View>
    )
}
