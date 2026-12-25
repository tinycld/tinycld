import { PageHeading } from '@tinycld/core/client/components/PageHeading'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { useOrgHref } from '@tinycld/core/client/lib/org-routes'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { ScrollView } from 'react-native'
import { DataSetForm } from '../components/DataSetForm'
import { DrawerMenuDemo } from '../components/DrawerMenuDemo'
import { ManySalesForm } from '../components/ManySalesForm'
import { ReturnForm } from '../components/ReturnForm'
import { SaleForm } from '../components/SaleForm'
import { TeamForm } from '../components/TeamForm'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

/** The navigation of core has no entry for the hub of the reports: a package links to it. */
function OpenReportsLink() {
    const orgHref = useOrgHref()
    return (
        <Button
            testID="salesstub-open-reports"
            variant="outline"
            className="self-start"
            onPress={() => openPage(orgHref('reports'))}
        >
            <ButtonText>Open Reports</ButtonText>
        </Button>
    )
}

/** The specs of the reports make their teams, sales and returns here. */
export default function SalesStubLanding() {
    return (
        <ScrollView
            testID="salesstub-landing"
            className="flex-1 bg-background"
            contentContainerClassName="gap-6 p-4"
        >
            <PageHeading className="text-lg font-semibold text-foreground">Sales stub</PageHeading>
            <OpenReportsLink />
            <TeamForm />
            <SaleForm />
            <ManySalesForm />
            <ReturnForm />
            <DataSetForm />
            <DrawerMenuDemo />
        </ScrollView>
    )
}
