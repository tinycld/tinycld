import { usePackage } from '@ferrobase/client/react'
import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { PageHeading } from '@tinycld/core/client/components/PageHeading'
import { packageHref } from '@tinycld/core/client/lib/org-routes'
import { useNavigateBack } from '@tinycld/core/client/lib/use-navigate-back'
import { useParams } from 'one'
import { Pressable, Text, View } from 'react-native'
import schema from '../../schema'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

function useSale(id: string) {
    const sales = usePackage('salesstub').collection(schema.sales)
    const { data } = useLiveQuery({
        queryKey: ['salesstub.sale', id],
        query: q =>
            q
                .from({ sale: sales })
                .where(({ sale }) => eq(sale.id, id))
                .findOne(),
    })
    return data
}

/** The record that a row of a report opens (`salesstub/sale/<id>`), with a Back to the report. */
export default function StubSale() {
    const { id = '' } = useParams<{ id: string }>()
    const sale = useSale(id)
    const goBack = useNavigateBack(() => packageHref('salesstub'))
    return (
        <View testID="stub-sale-screen" className="flex-1 gap-2 bg-background p-4">
            <Pressable
                testID="stub-sale-back"
                accessibilityRole="link"
                onPress={goBack}
                className="self-start"
            >
                <Text className="text-sm text-primary">Back</Text>
            </Pressable>
            <PageHeading
                testID="stub-sale-customer"
                className="text-lg font-semibold text-foreground"
            >
                {sale?.customer ?? ''}
            </PageHeading>
        </View>
    )
}
