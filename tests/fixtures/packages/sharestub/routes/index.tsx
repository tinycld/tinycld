import { useServerFetch } from '@tinycld/core/client/lib/data-context'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { packagePublicHref } from '@tinycld/core/client/lib/org-routes'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Text, View } from 'react-native'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

type Change = 'close' | 'end' | 'delete' | 'none'

function useOwnLink() {
    const serverFetch = useServerFetch()
    const share = useMutation({
        mutationFn: async (file: File): Promise<{ token: string }> => {
            const path = `/api/sharestub/documents?name=${encodeURIComponent(file.name)}`
            const headers = { 'Content-Type': file.type }
            return (await serverFetch(path, { method: 'POST', body: file, headers })).json()
        },
    })
    const change = useMutation({
        mutationFn: async (change: Change): Promise<{ downloads: number }> => {
            const body = JSON.stringify({ token: share.data?.token, change })
            const headers = { 'Content-Type': 'application/json' }
            const path = '/api/sharestub/change'
            return (await serverFetch(path, { method: 'POST', body, headers })).json()
        },
    })
    return { share, change }
}

/** Stands for the dialog of a package that makes a link and closes it. The specs run on the web only. */
export default function Landing() {
    const { share, change } = useOwnLink()
    return (
        <View className="items-start gap-3 p-4" testID="sharestub-landing">
            <input
                type="file"
                aria-label="File to share"
                onChange={({ target }) => {
                    const file = target.files?.[0]
                    if (file) share.mutate(file)
                }}
            />
            <Text testID="sharestub-link" className="text-foreground">
                {share.data ? `${packagePublicHref('sharestub')}/share/${share.data.token}` : ''}
            </Text>
            <ChangeButton label="Close the link" onPress={() => change.mutate('close')} />
            <ChangeButton label="End the link" onPress={() => change.mutate('end')} />
            <ChangeButton label="Delete the file" onPress={() => change.mutate('delete')} />
            <ChangeButton label="Count the downloads" onPress={() => change.mutate('none')} />
            <Text testID="sharestub-downloads" className="text-foreground">
                {change.data ? `Downloads: ${change.data.downloads}` : ''}
            </Text>
        </View>
    )
}

function ChangeButton({ label, onPress }: { label: string; onPress: () => void }) {
    return (
        <Button onPress={onPress}>
            <ButtonText>{label}</ButtonText>
        </Button>
    )
}
