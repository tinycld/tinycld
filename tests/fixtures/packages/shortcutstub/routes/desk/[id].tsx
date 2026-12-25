import { PageHeading } from '@tinycld/core/client/components/PageHeading'
import { PressableLink } from '@tinycld/core/client/components/PressableLink'
import { packageHref } from '@tinycld/core/client/lib/org-routes'
import { useWorkspaceStore } from '@tinycld/core/client/lib/stores/workspace-store'
import { useUrl } from '@tinycld/core/client/lib/use-url'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { type Href, useParams } from 'one'
import { useState } from 'react'
import { Text, View } from 'react-native'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

const openSidebar = () => useWorkspaceStore.getState().setDrawerOpen(true)

/** A detail that a query opens, with a main heading of its own. */
function Letter({ name }: { name: string | undefined }) {
    if (name === undefined) return null
    return <PageHeading className="text-foreground">{`Letter ${name}`}</PageHeading>
}

function useStamps() {
    const [isOpen, setOpen] = useState(false)
    const [names, setNames] = useState(['red', 'green', 'blue'])
    const [removed, setRemoved] = useState<string | null>(null)
    return {
        isOpen,
        open: () => setOpen(true),
        close: () => setOpen(false),
        names,
        removed,
        ask: setRemoved,
        keep: () => setRemoved(null),
        remove: () => {
            setNames(names.filter(name => name !== removed))
            setRemoved(null)
        },
    }
}

/** A dialog with rows. The question above it takes away the row that opened it. */
function Stamps() {
    const stamps = useStamps()
    const rows = stamps.names.map(name => (
        <Button key={name} onPress={() => stamps.ask(name)} testID={`stub-stamp-${name}`}>
            <ButtonText>{`Remove ${name}`}</ButtonText>
        </Button>
    ))
    return (
        <>
            <Button onPress={stamps.open} testID="stub-open-stamps">
                <ButtonText>Open stamps</ButtonText>
            </Button>
            <Dialog isOpen={stamps.isOpen} onClose={stamps.close} title="Stamps">
                <Dialog.Body>{rows}</Dialog.Body>
                <ConfirmDialog
                    isOpen={stamps.removed !== null}
                    onClose={stamps.keep}
                    onConfirm={stamps.remove}
                    title="Remove the stamp"
                    confirmLabel="Remove"
                />
            </Dialog>
        </>
    )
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
            <Stamps />
        </View>
    )
}
