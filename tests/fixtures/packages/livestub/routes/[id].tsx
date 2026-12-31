import { usePackage } from '@ferrobase/client/react'
import { DocumentLostWork } from '@tinycld/core/client/components/DocumentLostWork'
import { DocumentStatus } from '@tinycld/core/client/components/DocumentStatus'
import { DocumentTitle } from '@tinycld/core/client/components/DocumentTitle'
import { PageHeading } from '@tinycld/core/client/components/PageHeading'
import { PageLoading } from '@tinycld/core/client/components/PageLoading'
import { PresenceAvatars } from '@tinycld/core/client/components/PresenceAvatars'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { richTextCopy } from '@tinycld/core/client/lib/editor/rich/rich-text-copy'
import { useDocumentRoom } from '@tinycld/core/client/lib/realtime/use-document-room'
import { useRecord } from '@tinycld/core/client/lib/use-record'
import { useParams } from 'one'
import { Text, View } from 'react-native'
import { LiveBody } from '../client/LiveBody'
import { AccessControl, LockedWrite, SecondPart, StoredText } from '../client/PageParts'
import schema from '../schema'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

interface PageRow {
    id: string
    title: string
    /** The id of the document */
    body: string | null
    access: string
    isMine: boolean
}

function usePageRow(): { page: PageRow | undefined; isLoading: boolean } {
    const { id } = useParams<{ id: string }>()
    const { user } = useAuth()
    const pages = usePackage('livestub').collection(schema.pages)
    const { record, isLoading } = useRecord(pages, id)
    if (record === undefined) return { page: undefined, isLoading }
    const { id: pageId, title, body, access, owner } = record
    const page = { id: pageId, title, body: body ?? null, access, isMine: owner === user.id }
    return { page, isLoading }
}

function LivePage({ page }: { page: PageRow }) {
    const room = useDocumentRoom(page.body, {
        title: page.title,
        getCopy: richTextCopy('prosemirror', page.title),
    })
    return (
        <View testID="live-page" className="flex-1 gap-3 bg-background p-4">
            <DocumentTitle title={page.title} />
            <PageHeading className="text-lg font-semibold text-foreground">
                {page.title}
            </PageHeading>
            <View className="min-h-6 flex-row items-center">
                <PresenceAvatars awareness={room.awareness} testID="live-avatars" />
            </View>
            <DocumentStatus room={room} />
            <DocumentLostWork room={room} />
            <LiveBody room={room} />
            <SecondPart body={page.body} />
            <LockedWrite doc={room.doc} />
            <StoredText page={page.id} />
            <OwnerControl page={page} />
        </View>
    )
}

function OwnerControl({ page }: { page: PageRow }) {
    if (!page.isMine) return null
    return <AccessControl page={page.id} access={page.access} />
}

export default function LivePageRoute() {
    const { page, isLoading } = usePageRow()
    if (page) return <LivePage key={page.id} page={page} />
    if (isLoading) return <PageLoading />
    return (
        <View className="flex-1 bg-background p-4">
            <Text testID="live-missing" className="text-foreground">
                You cannot open this page
            </Text>
        </View>
    )
}
