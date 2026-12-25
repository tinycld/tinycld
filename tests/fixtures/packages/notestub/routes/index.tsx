import { usePackage } from '@ferrobase/client/react'
import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { EmptyState } from '@tinycld/core/client/components/EmptyState'
import { LazyEditor, type LazyEditorSlots } from '@tinycld/core/client/components/editor/LazyEditor'
import { PageHeading } from '@tinycld/core/client/components/PageHeading'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { useDraft, useDraftStore } from '@tinycld/core/client/lib/editor/warm'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { saveNewRecord, useNewRecordId } from '@tinycld/core/client/lib/new-record'
import { notify } from '@tinycld/core/client/lib/notify'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { PlainInput } from '@tinycld/core/client/ui/PlainInput'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { NoteComments, NoteRow } from '../client/NoteComments'
import { SourceList } from '../client/SourceList'
import schema from '../schema'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

const REPLY = 'notestub:reply'

const ReplyEditor = ({ EditorComponent }: LazyEditorSlots) => <EditorComponent />

/** A reply that nobody sends. The device keeps its text, so a spec can look at what stays there. */
function ReplyBox() {
    const drafts = useDraftStore()
    const draft = useDraft(REPLY)
    return (
        <LazyEditor
            testID="notestub-reply"
            surfaceId={REPLY}
            value={draft ?? ''}
            contentFormat="markdown"
            canEdit
            onCommit={() => undefined}
            onRelease={text => drafts?.stash(REPLY, text)}
            accessibilityLabel="Reply"
            editorOptions={{ placeholder: 'Write a reply' }}
            readView={<Text className="text-foreground">{draft ?? 'Write a reply'}</Text>}
            renderEditor={slots => <ReplyEditor {...slots} />}
        />
    )
}

function useMyNotes() {
    const { user } = useAuth()
    const notes = usePackage('notestub').collection(schema.notes)
    const { data } = useLiveQuery({
        queryKey: ['my-notes', user.id],
        query: q => q.from({ note: notes }).where(({ note }) => eq(note.owner, user.id)),
    })
    const record = useNewRecordId()
    const [draft, setDraft] = useState('')
    const add = useMutation({
        mutationFn: (title: string) =>
            saveNewRecord(notes, record, {
                values: { title },
                insert: id => notes.insert({ id, title, owner: user.id }),
                change: (id, changed) =>
                    notes.update(id, row => {
                        Object.assign(row, changed)
                    }),
            }),
        onSuccess: () => setDraft(''),
    })
    const submit = () => {
        const title = draft.trim()
        if (title && !add.isPending) add.mutate(title)
    }
    return { notes: data ?? [], draft, setDraft, submit }
}

/** The notes of the user. The server refuses a note of a user with read-only access to this package. */
function Notes() {
    const { notes, draft, setDraft, submit } = useMyNotes()
    const rows = notes.map(({ id, title }) => <NoteRow key={id} id={id} title={title} />)
    return (
        <View className="gap-2">
            <PlainInput
                className="rounded-lg border border-border p-3 text-foreground"
                value={draft}
                onChangeText={setDraft}
                onSubmitEditing={submit}
                accessibilityLabel="New note"
            />
            {rows}
        </View>
    )
}

const ping = () => notify.emit({ event: 'notestub.pinged', title: 'Pinged' })
const makeReady = () =>
    notify.emit({
        event: 'notestub.ready',
        title: 'Note ready',
        body: 'The note that you asked for is there.',
        path: '/a/settings/about',
        data: { note: 'first' },
    })

/** What a feature tells the user: with a message only, and also with a row for the bell. */
function Messages() {
    return (
        <View className="flex-row gap-2">
            <Button testID="notestub-ping" onPress={ping}>
                <ButtonText>Ping</ButtonText>
            </Button>
            <Button testID="notestub-ready" onPress={makeReady}>
                <ButtonText>Make ready</ButtonText>
            </Button>
        </View>
    )
}

export default function NoteStubLanding() {
    return (
        <View className="flex-1 gap-4 bg-background p-4" testID="notestub-landing">
            <PageHeading className="text-lg font-semibold text-foreground">Notes</PageHeading>
            <EmptyState message="Note stub landing" />
            <Messages />
            <Notes />
            <ReplyBox />
            <NoteComments />
            <SourceList />
        </View>
    )
}
