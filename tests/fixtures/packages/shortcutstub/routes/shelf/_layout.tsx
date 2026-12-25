import { PageHeading } from '@tinycld/core/client/components/PageHeading'
import { PageStack } from '@tinycld/core/client/components/PageStack'
import { PressableLink } from '@tinycld/core/client/components/PressableLink'
import { packageHref } from '@tinycld/core/client/lib/org-routes'
import type { Href } from 'one'
import { Text, View } from 'react-native'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

function Book({ to }: { to: string }) {
    return (
        <PressableLink href={`${packageHref('shortcutstub')}/shelf/${to}` as Href}>
            <Text className="text-foreground">{to}</Text>
        </PressableLink>
    )
}

// A list that stays, with its detail beside it
export default function ShortcutStubShelf() {
    return (
        <View className="flex-1 gap-4 bg-background p-4" testID="stub-shelf">
            <PageHeading className="text-foreground">Shelf</PageHeading>
            <Book to="one" />
            <Book to="two" />
            <Book to="two?size=large" />
            <Book to="titled" />
            <PageStack />
        </View>
    )
}
