import { PreviewModal } from '@tinycld/core/client/file-viewer/PreviewModal'
import type { PickedFile } from '@tinycld/core/client/file-viewer/picked-file'
import type { FilePreviewSource, PreviewAction } from '@tinycld/core/client/file-viewer/types'
import { usePickFiles } from '@tinycld/core/client/file-viewer/use-pick-files'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useFiles } from '@tinycld/core/client/lib/use-files'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Copy, FolderInput, Star, StarOff } from 'lucide-react-native'
import { useState } from 'react'
import { Text, View } from 'react-native'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

/** Uploads files, and opens them in the viewer with the actions of the page: two, and two more for a file with a star. */
export default function FileViewerPage() {
    const { sources, choose } = useUploadedFiles()
    const [openAt, setOpenAt] = useState<number | null>(null)
    const [starred, setStarred] = useState('')
    const [copies, setCopies] = useState(0)
    const actions: PreviewAction[] = [
        {
            id: 'fixture.star',
            icon: Star,
            label: 'Star',
            onPress: ({ displayName }) => setStarred(displayName),
        },
        {
            id: 'fixture.move',
            icon: FolderInput,
            label: 'Move to folder',
            onPress: (_, { close }) => close(),
        },
        {
            id: 'fixture.unstar',
            icon: StarOff,
            label: 'Remove star',
            isApplicable: ({ displayName }) => displayName === starred,
            onPress: () => setStarred(''),
        },
        {
            id: 'fixture.copy',
            icon: Copy,
            label: 'Make a copy',
            isApplicable: ({ displayName }) => displayName === starred,
            onPress: () => setCopies(count => count + 1),
        },
    ]
    const stepTo = (index: number) => (sources[index] ? () => setOpenAt(index) : undefined)
    const at = openAt ?? 0
    const buttons = sources.map(({ fileId, displayName }, index) => (
        <Button key={fileId} variant="outline" onPress={() => setOpenAt(index)}>
            <ButtonText numberOfLines={1}>{`Open ${displayName}`}</ButtonText>
        </Button>
    ))
    return (
        <View className="flex-1 gap-3 p-4">
            <Button onPress={choose}>
                <ButtonText>Choose files</ButtonText>
            </Button>
            {buttons}
            <Text testID="starred">{starred}</Text>
            <Text testID="copies">{copies}</Text>
            <PreviewModal
                isVisible={openAt !== null}
                source={sources[at] ?? null}
                onClose={() => setOpenAt(null)}
                onPrevious={stepTo(at - 1)}
                onNext={stepTo(at + 1)}
                actions={actions}
            />
        </View>
    )
}

function useUploadedFiles() {
    const { pickFiles } = usePickFiles()
    const { uploadFile } = useFiles()
    const [sources, setSources] = useState<FilePreviewSource[]>([])
    const upload = async ({ file, name, type, size }: PickedFile) => {
        const { id } = await uploadFile(file)
        return { fileId: id, displayName: name, mimeType: type, size }
    }
    const { mutate } = useMutation({
        mutationFn: async () => Promise.all((await pickFiles()).map(upload)),
        onSuccess: setSources,
    })
    return { sources, choose: () => mutate() }
}
