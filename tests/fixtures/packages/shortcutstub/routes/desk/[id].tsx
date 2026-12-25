import { PageHeading } from '@tinycld/core/client/components/PageHeading'
import { PressableLink } from '@tinycld/core/client/components/PressableLink'
import { packageHref } from '@tinycld/core/client/lib/org-routes'
import { useWorkspaceStore } from '@tinycld/core/client/lib/stores/workspace-store'
import { useUrl } from '@tinycld/core/client/lib/use-url'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { type Href, useParams } from 'one'
import { Text, View } from 'react-native'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

const openSidebar = () => useWorkspaceStore.getState().setDrawerOpen(true)

/** A detail that a query opens, with a main heading of its own. */
function Letter({ name }: { name: string | undefined }) {
    if (name === undefined) return null
    return <PageHeading className="text-foreground">{`Letter ${name}`}</PageHeading>
}

export default function ShortcutStubTray() {
    const { id } = useParams<{ id: string }>()
    const { params } = useUrl<{ letter?: string }>()
    return (
        <View className="flex-1 gap-4 bg-background p-4">
            <PageHeading className="text-foreground">{`Tray ${id}`}</PageHeading>
            <Button onPress={openSidebar} testID="stub-open-sidebar">
                <ButtonText>Open sidebar</ButtonText>
            </Button>
            <PressableLink
                href={`${packageHref('shortcutstub')}/desk/${id}?letter=one` as Href}
                testID="stub-open-letter"
            >
                <Text className="text-foreground">Open letter</Text>
            </PressableLink>
            <Letter name={params.letter} />
        </View>
    )
}
