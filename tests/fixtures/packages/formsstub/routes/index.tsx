import { KeyboardScrollView } from '@tinycld/core/client/components/KeyboardScrollView'
import { PageHeading } from '@tinycld/core/client/components/PageHeading'
import { View } from 'react-native'
import { Orders } from '../client/orders'
import { Widgets } from '../client/widgets'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

export default function FormsStubPage() {
    return (
        <KeyboardScrollView className="flex-1 bg-background">
            <View testID="formsstub-landing" className="gap-6 p-4">
                <PageHeading>Forms Stub</PageHeading>
                <Orders />
                <Widgets />
            </View>
        </KeyboardScrollView>
    )
}
