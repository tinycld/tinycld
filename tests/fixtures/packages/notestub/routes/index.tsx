import { EmptyState } from '@tinycld/core/client/components/EmptyState'
import { LazyEditor, type LazyEditorSlots } from '@tinycld/core/client/components/editor/LazyEditor'
import { useDraft, useDraftStore } from '@tinycld/core/client/lib/editor/warm'
import { Text, View } from 'react-native'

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

export default function NoteStubLanding() {
    return (
        <View className="flex-1 bg-background p-4" testID="notestub-landing">
            <EmptyState message="Note stub landing" />
            <ReplyBox />
        </View>
    )
}
