import { useQuery } from '@tanstack/react-query'
import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import type { PreviewProps } from '@tinycld/core/client/file-viewer/types'
import { readTextStart } from '@tinycld/core/client/internal/file-viewer/read-text-start'
import { ViewerFile } from '@tinycld/core/client/internal/file-viewer/ViewerFile'
import { fetchWithNoUser } from '@tinycld/core/client/internal/lib/fetch-with-no-user'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { ScrollView, Text, View } from 'react-native'

/** The first part of a text. HTML and SVG are a text here too: a file of a user must never run in the page. */
export function TextPreview(props: PreviewProps) {
    return (
        <ViewerFile {...props}>
            {({ url, onFail }) => (
                <TextStart
                    url={url}
                    fileId={props.source.fileId}
                    isShared={props.source.url !== undefined}
                    onFail={onFail}
                />
            )}
        </ViewerFile>
    )
}

interface TextStartProps {
    url: string
    fileId: string
    isShared: boolean
    onFail: () => void
}

function TextStart({ url, fileId, isShared, onFail }: TextStartProps) {
    const { data } = useTextStart({ url, fileId, isShared, onFail })
    if (data === undefined) return <LoadingState />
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

function useTextStart({ url, fileId, isShared, onFail }: TextStartProps) {
    const db = useDb()
    const fetchFile = isShared || db === null ? fetchWithNoUser : db.fetch
    return useQuery({
        // Not the address: who has it can read the file
        queryKey: ['core.file-text', fileId],
        queryFn: async ({ signal }) => {
            try {
                return await readTextStart(init => fetchFile(url, { ...init, signal }))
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
