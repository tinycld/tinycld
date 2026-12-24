import { PublicShareLayout } from '@tinycld/core/client/components/public-share/PublicShareLayout'
import { useShareSession } from '@tinycld/core/client/lib/share-session'

const SHARE = '/api/sharestub/share'

export function SharedDocument({ token }: { token: string }) {
    const { request } = useShareSession({ address: `${SHARE}/open`, token })
    const read = async (path: string, init?: RequestInit) =>
        (await request(`${SHARE}/${path}`, init)).json()
    return (
        <PublicShareLayout
            queryKey={['sharestub.share', token]}
            fetchMetadata={() => read('document')}
            fetchDownloadUrl={async () => (await read('download', { method: 'POST' })).fileUrl}
        />
    )
}
