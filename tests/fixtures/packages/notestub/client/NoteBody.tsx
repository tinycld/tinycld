import type { FerrobaseRow } from '@ferrobase/client'
import { usePackage } from '@ferrobase/client/react'
import {
    type LazyEditorSlots,
    useLazyEditor,
} from '@tinycld/core/client/components/editor/LazyEditor'
import { RichTextToolbar } from '@tinycld/core/client/components/editor/RichTextToolbar'
import { MarkdownRenderer } from '@tinycld/core/client/components/MarkdownRenderer'
import type { ToolbarItem } from '@tinycld/core/client/components/ResponsiveToolbar'
import type { EditorCommands } from '@tinycld/core/client/lib/editor/types'
import { performMutations, useMutation } from '@tinycld/core/client/lib/mutations'
import { useFileUrl } from '@tinycld/core/client/lib/use-file-url'
import { useFiles } from '@tinycld/core/client/lib/use-files'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { fileSrc } from '@tinycld/core/shared/lib/editor/rich/authed-image'
import { editorScaleFor } from '@tinycld/core/shared/lib/editor/rich/editor-scale'
import { Check, Code, Heading2, Undo2, X } from 'lucide-react-native'
import { useCallback, useEffect, useRef } from 'react'
import { Text, View } from 'react-native'
import schema from '../schema'

type Note = FerrobaseRow<typeof schema.notes>

const SCALE = editorScaleFor('description')

interface Drop {
    picture: File
    at: number
    /** The commands of the editor at the time of the drop */
    editor: EditorCommands | null
}

function useBodyWrites({ id }: Pick<Note, 'id'>) {
    const notes = usePackage('notestub').collection(schema.notes)
    const { uploadFile } = useFiles()
    const commands = useRef<EditorCommands | null>(null)
    const save = useMutation({
        mutationFn: function* (body: string) {
            yield notes.update(id, draft => {
                draft.body = body
            })
        },
    })
    const paste = useMutation({
        mutationFn: async ({ picture, at, editor }: Drop) => {
            const stored = await uploadFile(picture)
            // In the record first: a file with no record goes away after a day
            await performMutations(function* () {
                yield notes.update(id, draft => {
                    draft.image = stored.id
                })
            })
            // Not into an edit that began during the upload
            if (commands.current === editor) editor?.insertImageAt?.(fileSrc(stored.id), at)
        },
    })
    return { commands, save, paste }
}

/** The editor takes a stored file by itself. The read view needs the signed address from its caller. */
function BodyView({ body, image }: Pick<Note, 'body' | 'image'>) {
    const { url } = useFileUrl(image)
    const addressOf = useCallback(
        (uri: string) => (image && url && uri === fileSrc(image) ? url : uri),
        [image, url]
    )
    if (!body) return <Text className="text-muted-foreground">Write the body</Text>
    return <MarkdownRenderer body={body} purpose="description" transformImageUri={addressOf} />
}

interface BodyEditorProps extends LazyEditorSlots {
    commandsRef: { current: EditorCommands | null }
}

function BodyEditor({ commandsRef, ...slots }: BodyEditorProps) {
    const { EditorComponent, commands, toolbarState, submit, cancel } = slots
    // A paste comes to the options of the surface, which have no commands
    useEffect(() => {
        commandsRef.current = commands
        return () => {
            commandsRef.current = null
        }
    }, [commands, commandsRef])
    const more: ToolbarItem[] = [
        button('Code', Code, () => commands.toggleCode?.()),
        button('Heading', Heading2, () => commands.toggleHeading(2)),
        button('Undo', Undo2, commands.undo),
    ]
    const ends: ToolbarItem[] = [button('Save', Check, submit), button('Cancel', X, cancel)]
    return (
        <View>
            <EditorComponent />
            <RichTextToolbar
                commands={commands}
                toolbarState={toolbarState}
                trailingItems={more}
                rightItems={ends}
            />
        </View>
    )
}

const button = (label: string, icon: typeof Check, onPress: () => void): ToolbarItem => ({
    type: 'button',
    key: label,
    label,
    icon,
    onPress: () => onPress(),
})

/** The body of a note: its owner edits it, and each other member reads it. */
export function NoteBody({ note, canEdit }: { note: Note; canEdit: boolean }) {
    const { commands, save, paste } = useBodyWrites(note)
    const { header, body, draftNotice, handle } = useLazyEditor({
        surfaceId: `notestub:body:${note.id}`,
        value: note.body ?? '',
        contentFormat: 'markdown',
        canEdit,
        commitOnDisplace: true,
        onCommit: text => save.mutateAsync(text),
        accessibilityLabel: 'Body',
        testID: 'note-body-read',
        editorOptions: {
            placeholder: 'Write the body',
            scale: SCALE,
            onImageDrop: ([picture], at) => paste.mutate({ picture, at, editor: commands.current }),
        },
        readView: <BodyView {...note} />,
        renderHeader: ({ isEditing }) => (
            <Text testID="note-body-header" className="text-muted-foreground">
                {isEditing ? 'Editing' : 'Reading'}
            </Text>
        ),
        renderEditor: slots => <BodyEditor {...slots} commandsRef={commands} />,
    })
    return (
        <View testID="note-body" className="gap-1">
            {header}
            {body}
            {draftNotice}
            <WriteButton isVisible={canEdit} onPress={() => handle.edit()} />
        </View>
    )
}

function WriteButton({ isVisible, onPress }: { isVisible: boolean; onPress: () => void }) {
    if (!isVisible) return null
    return (
        <Button size="sm" variant="ghost" className="self-start" onPress={onPress}>
            <ButtonText>Write the body</ButtonText>
        </Button>
    )
}
