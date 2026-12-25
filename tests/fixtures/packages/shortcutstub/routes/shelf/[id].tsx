import { PageHeading } from '@tinycld/core/client/components/PageHeading'
import { useParams } from 'one'
import { Text, View } from 'react-native'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

function OwnHeading({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <PageHeading className="text-foreground">Titled book</PageHeading>
}

export default function ShortcutStubBook() {
    const { id } = useParams<{ id: string }>()
    return (
        <View className="gap-4 p-4">
            <OwnHeading isVisible={id === 'titled'} />
            <Text testID="stub-book" className="text-foreground">
                {id}
            </Text>
        </View>
    )
}
