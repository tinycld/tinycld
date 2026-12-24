import { useQuery } from '@tanstack/react-query'
import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import type { PreviewProps } from '@tinycld/core/client/file-viewer/types'
import { GenericPreview } from '@tinycld/core/client/internal/file-viewer/previews/GenericPreview'
import { readTextStart } from '@tinycld/core/client/internal/file-viewer/read-text-start'
import { ViewerFile } from '@tinycld/core/client/internal/file-viewer/ViewerFile'
import { fetchWithNoUser } from '@tinycld/core/client/internal/lib/fetch-with-no-user'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { useId } from 'react'
import { ScrollView, Text, View } from 'react-native'

/** The first part of a text. HTML and SVG are a text here too: a file of a user must never run in the page. */
export function TextPreview(props: PreviewProps) {
    return (
        <ViewerFile {...props}>
            {({ url, onFail }) => <TextStart {...props} url={url} onFail={onFail} />}
        </ViewerFile>
    )
}

type TextStartProps = PreviewProps & { url: string; onFail: () => void }

function TextStart({ url, onFail, ...preview }: TextStartProps) {
    const { data } = useTextStart({ url, onFail, source: preview.source })
    if (data === undefined) return <LoadingState />
    if (data === null) return <GenericPreview {...preview} />
    return (
        <View className="flex-1">
            <Note text="Only the first part of the file is shown." isVisible={data.isCut} />
            <Note text="This file is empty." isVisible={data.text === ''} />
            <ScrollView className="flex-1" contentContainerClassName="p-4">
                <Text selectable className="font-mono text-[13px] text-foreground">
                    {data.text}
                </Text>
            </ScrollView>
        </View>
    )
}

function useTextStart({ url, onFail, source }: Pick<TextStartProps, 'url' | 'onFail' | 'source'>) {
    const db = useDb()
    const fetchFile = source.url !== undefined || db === null ? fetchWithNoUser : db.fetch
    // Not the id of the file, which is empty for each shared file, and not the address: who has it can read the file.
    // `ViewerFile` mounts this again for each address, so a mount has one text.
    const mount = useId()
    return useQuery({
        queryKey: ['core.file-text', mount],
        queryFn: async ({ signal }) => {
            try {
                return await readTextStart(init => fetchFile(url, { ...init, signal }), source.size)
            } catch (error) {
                if (!signal.aborted) onFail()
                throw error
            }
        },
        // `ViewerFile` has the one retry, with a new address
        retry: false,
        // Offline, the default waits with no end
        networkMode: 'always',
        staleTime: Number.POSITIVE_INFINITY,
        gcTime: 0,
    })
}

function Note({ text, isVisible }: { text: string; isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <Text className="border-b border-border px-4 py-2 text-sm text-muted-foreground">
            {text}
        </Text>
    )
}
