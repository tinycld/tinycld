import { usePackage } from '@ferrobase/client/react'
import { EditorScrollView } from '@tinycld/core/client/components/editor/EditorScrollView'
import { PageHeading } from '@tinycld/core/client/components/PageHeading'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { useRecord } from '@tinycld/core/client/lib/use-record'
import { useParams } from 'one'
import { Text, View } from 'react-native'
import { NoteBody } from '../client/NoteBody'
import { NoteActions, NotePeople, NoteReactions, NoteReply } from '../client/NoteExtras'
import schema from '../schema'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

export default function NotePage() {
    const { id } = useParams<{ id: string }>()
    const { user } = useAuth()
    const notes = usePackage('notestub').collection(schema.notes)
    const { record: note } = useRecord(notes, id)
    if (note === undefined) return null
    return (
        <EditorScrollView className="flex-1 bg-background">
            <View testID="note-page" className="gap-4 p-4">
                <PageHeading className="text-lg font-semibold text-foreground">
                    {note.title}
                </PageHeading>
                <NoteActions />
                <NoteBody note={note} canEdit={note.owner === user.id} />
                <NoteReply note={note.id} />
                <NoteReactions />
                <NotePeople />
                <Text testID="note-stored" className="text-muted-foreground">
                    {note.body}
                </Text>
            </View>
        </EditorScrollView>
    )
}
