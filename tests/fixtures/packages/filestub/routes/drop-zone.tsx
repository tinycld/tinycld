import { newId } from '@ferrobase/client'
import { DropZone } from '@tinycld/core/client/components/DropZone'
import { useUploadStore, useUploadsForScope } from '@tinycld/core/client/file-viewer/upload-store'
import { usePickFiles } from '@tinycld/core/client/file-viewer/use-pick-files'
import { useRichEditor } from '@tinycld/core/client/lib/editor/rich'
import { errorToString } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import type { UploadFile } from '@tinycld/core/client/lib/upload-file'
import { useFiles } from '@tinycld/core/client/lib/use-files'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { useState } from 'react'
import { Text, View } from 'react-native'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

const OUTER = 'outer'
const INNER = 'inner'

/** A zone in a zone, each with its uploads, two fields that take a drop themselves, and editors in and beside a zone. */
export default function DropZonePage() {
    const [isEnabled, setIsEnabled] = useState(true)
    const outer = useUploads(OUTER)
    const inner = useUploads(INNER)
    return (
        <View className="flex-1 gap-3 p-4">
            <Button onPress={() => setIsEnabled(!isEnabled)}>
                <ButtonText>{isEnabled ? 'Disable' : 'Enable'}</ButtonText>
            </Button>
            <ImageEditor label="Loose editor" testID="loose-images" />
            <DropZone
                testID="outer"
                label="Drop on the outer zone"
                isEnabled={isEnabled}
                onDrop={outer.upload}
            >
                <View className="flex-1 gap-3 p-4">
                    <Button onPress={outer.choose}>
                        <ButtonText>Choose files</ButtonText>
                    </Button>
                    <UploadList scopeId={OUTER} />
                    <OwnDropField />
                    <input type="file" aria-label="Own files" />
                    <Editors />
                    <DropZone
                        testID="inner"
                        label="Drop on the inner zone"
                        isEnabled
                        onDrop={inner.upload}
                    >
                        <UploadList scopeId={INNER} />
                    </DropZone>
                </View>
            </DropZone>
        </View>
    )
}

/** It takes the files itself, with handlers of React that also stop the events. */
function OwnDropField() {
    const [taken, setTaken] = useState('')
    return (
        <textarea
            aria-label="Own drop"
            value={taken}
            onChange={event => setTaken(event.target.value)}
            onDragOver={event => {
                event.preventDefault()
                event.stopPropagation()
            }}
            onDrop={event => {
                event.preventDefault()
                event.stopPropagation()
                setTaken(event.dataTransfer.files[0]?.name ?? '')
            }}
        />
    )
}

/** The editor of core, with images and without. */
function Editors() {
    const plain = useRichEditor({ accessibilityLabel: 'Plain editor' })
    return (
        <View className="gap-3">
            <plain.EditorComponent />
            <ImageEditor label="Image editor" testID="editor-images" />
        </View>
    )
}

/** Shows the names of the images that the editor got last. */
function ImageEditor({ label, testID }: { label: string; testID: string }) {
    const [images, setImages] = useState('')
    const { EditorComponent } = useRichEditor({
        accessibilityLabel: label,
        onImageDrop: files => setImages(files.map(({ name }) => name).join(' ')),
    })
    return (
        <View>
            <EditorComponent />
            <Text testID={testID}>{images}</Text>
        </View>
    )
}

function UploadList({ scopeId }: { scopeId: string }) {
    const uploads = useUploadsForScope(scopeId)
    const rows = uploads.map(({ id, name, status }) => <Text key={id}>{`${name}: ${status}`}</Text>)
    return <View testID={`${scopeId}-uploads`}>{rows}</View>
}

function useUploads(scopeId: string) {
    const { uploadFile } = useFiles()
    const { pickFiles } = usePickFiles()
    const { add, update } = useUploadStore.getState()

    async function send(id: string, file: UploadFile) {
        update(id, { status: 'uploading' })
        try {
            await uploadFile(file, { onProgress: loaded => update(id, { loaded }) })
            update(id, { status: 'done' })
        } catch (error) {
            update(id, { status: 'error', errorMessage: errorToString(error) })
        }
    }
    function upload(files: UploadFile[]) {
        const rows = files.map(file => ({ id: newId(), file }))
        add(
            rows.map(({ id, file: { name, size } }) => ({
                ...{ id, name, size, scopeId },
                loaded: 0,
                status: 'pending' as const,
            }))
        )
        for (const { id, file } of rows) void send(id, file)
    }
    const { mutate } = useMutation({
        mutationFn: () => pickFiles(),
        onSuccess: picked => upload(picked.map(({ file }) => file)),
    })
    return { upload, choose: () => mutate() }
}
