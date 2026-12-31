import { usePackage } from '@ferrobase/client/react'
import { useServerFetch } from '@tinycld/core/client/lib/data-context'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import type { DocumentRoom } from '@tinycld/core/client/lib/realtime/types'
import { useDocumentRoom } from '@tinycld/core/client/lib/realtime/use-document-room'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Text, View } from 'react-native'
import schema from '../schema'

/** Another part of the page with the same document: it gets the same room. */
export function SecondPart({ body }: { body: string | null }) {
    const { status, canEdit } = useDocumentRoom(body)
    const right = canEdit ? 'can edit' : 'cannot edit'
    return (
        <Text testID="live-second" className="text-muted-foreground">
            {`${status}, ${right}`}
        </Text>
    )
}

/** An edit that the server refuses for good, as one that only server code can make. */
export function LockedWrite({ doc }: { doc: DocumentRoom['doc'] }) {
    return (
        <Button size="sm" variant="outline" onPress={() => doc?.getMap('locked').set('at', 1)}>
            <ButtonText>Write the locked part</ButtonText>
        </Button>
    )
}

/** The derived text that the server holds. */
export function StoredText({ page }: { page: string }) {
    const serverFetch = useServerFetch()
    const stored = useMutation({
        mutationFn: async () => {
            const response = await serverFetch(`/api/livestub/stored?page=${page}`)
            if (!response.ok) throw new Error(`the stored text did not come: ${response.status}`)
            const { text } = await response.json()
            return String(text ?? '')
        },
    })
    return (
        <View className="gap-1">
            <Button size="sm" variant="outline" onPress={() => stored.mutate()}>
                <ButtonText>Read the stored text</ButtonText>
            </Button>
            <Text testID="live-stored" className="text-muted-foreground">
                {stored.data}
            </Text>
        </View>
    )
}

const ACCESS = ['edit', 'read', 'none'] as const

/** What the other members can do, for the owner of the page. */
export function AccessControl({ page, access }: { page: string; access: string }) {
    const pages = usePackage('livestub').collection(schema.pages)
    const change = useMutation({
        mutationFn: function* (next: (typeof ACCESS)[number]) {
            yield pages.update(page, row => {
                row.access = next
            })
        },
    })
    const buttons = ACCESS.map(next => (
        <Button key={next} size="sm" variant="outline" onPress={() => change.mutate(next)}>
            <ButtonText>{`Let others ${next}`}</ButtonText>
        </Button>
    ))
    return (
        <View className="gap-2">
            <Text testID="live-access" className="text-foreground">{`Others: ${access}`}</Text>
            <View className="flex-row flex-wrap gap-2">{buttons}</View>
        </View>
    )
}
