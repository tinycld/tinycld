import { hashKey } from '@tanstack/react-query'
import { DocumentTitle } from '@tinycld/core/client/components/DocumentTitle'
import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import type { PublicShareMetadata } from '@tinycld/core/client/components/public-share/types'
import type { FilePreviewSource } from '@tinycld/core/client/file-viewer/types'
import { PreviewBody } from '@tinycld/core/client/internal/file-viewer/PreviewBody'
import { useDownload } from '@tinycld/core/client/internal/file-viewer/use-download'
import {
    type PublicShareOptions,
    usePublicShare,
} from '@tinycld/core/client/internal/lib/sharing/use-public-share'
import { errorToString } from '@tinycld/core/client/lib/errors'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useSafeAreaPadding } from '@tinycld/core/client/lib/use-safe-area'
import { Button, ButtonIcon, ButtonText } from '@tinycld/core/client/ui/button'
import { CloudOff, Download, Link2Off, type LucideIcon } from 'lucide-react-native'
import type { ReactNode } from 'react'
import { Text, View } from 'react-native'

export interface PublicShareLayoutProps extends PublicShareOptions {
    /** In the place of the viewer of the file, for example an editor. */
    renderPreview?: (metadata: PublicShareMetadata) => ReactNode
}

/**
 * The public page of one shared file: its name, the viewer of its type, and the download. It works with no user. When the
 * server refuses the link, the page takes the file away and says why, also while it is open.
 *
 *     const { request } = useShareSession({ address: '/api/widgets/share/open', token })
 *     const read = async (path: string, init?: RequestInit) => (await request(path, init)).json()
 *     return (
 *         <PublicShareLayout
 *             queryKey={['widgets.share', token]}
 *             fetchMetadata={() => read('/api/widgets/share/photo')}
 *             fetchDownloadUrl={async () =>
 *                 (await read('/api/widgets/share/download', { method: 'POST' })).fileUrl
 *             }
 *         />
 *     )
 */
export function PublicShareLayout(props: PublicShareLayoutProps) {
    // A new mount for another link: nothing of the first one can stay on the screen
    return <SharePage key={hashKey(props.queryKey)} {...props} />
}

function SharePage({ renderPreview, ...options }: PublicShareLayoutProps) {
    const { metadata, source, refusal, error, retry, download } = usePublicShare(options)
    if (refusal) return <Refused status={refusal.status} />
    if (metadata === null || source === null) return <NotYetOpen error={error} onRetry={retry} />
    const preview = renderPreview ? (
        renderPreview(metadata)
    ) : (
        <PreviewBody source={source} onClose={noClose} onDownload={download} />
    )
    return (
        <View className="flex-1 bg-background">
            <DocumentTitle title={metadata.name} includeOrg={false} />
            <ShareHeader source={source} orgName={metadata.orgName} onDownload={download} />
            <ReadFailedNotice isVisible={error !== null} onRetry={retry} />
            <View className="flex-1 overflow-hidden">{preview}</View>
        </View>
    )
}

/** The viewer is the page, so there is nothing to close. */
const noClose = () => {}

interface ShareHeaderProps {
    source: FilePreviewSource
    orgName?: string
    onDownload: () => Promise<void>
}

function ShareHeader({ source, orgName, onDownload }: ShareHeaderProps) {
    const { isDownloading, download } = useDownload(source, onDownload)
    return (
        <HeaderBar title={source.displayName} orgName={orgName}>
            <Button
                className="min-h-11"
                accessibilityLabel={`Download ${source.displayName}`}
                isDisabled={isDownloading}
                onPress={download}
            >
                <ButtonIcon as={Download} />
                <ButtonText>{isDownloading ? 'Downloading…' : 'Download'}</ButtonText>
            </Button>
        </HeaderBar>
    )
}

interface HeaderBarProps {
    title: string
    orgName?: string
    children?: ReactNode
}

function HeaderBar({ title, orgName, children }: HeaderBarProps) {
    const { paddingBottom: _, ...padding } = useSafeAreaPadding({ horizontal: 16, top: 8 })
    return (
        <View className="flex-row items-center gap-3 border-b border-border pb-2" style={padding}>
            <View className="min-h-11 min-w-0 flex-1 justify-center">
                <Text
                    role="heading"
                    aria-level={1}
                    numberOfLines={1}
                    className="text-base font-semibold text-foreground"
                >
                    {title}
                </Text>
                <SharedFrom name={orgName} />
            </View>
            {children}
        </View>
    )
}

function SharedFrom({ name }: { name?: string }) {
    if (!name) return null
    return (
        <Text numberOfLines={1} className="text-xs text-muted-foreground">
            Shared from {name}
        </Text>
    )
}

interface NoticeProps {
    isVisible: boolean
    onRetry: () => void
}

function ReadFailedNotice({ isVisible, onRetry }: NoticeProps) {
    const look = isVisible ? 'border-b border-border bg-muted px-4 py-1' : ''
    return (
        <View className={`flex-row items-center gap-3 ${look}`}>
            {/* Always there: a screen reader reads a change of the text, and not an element that comes with its text. */}
            <View role="status" aria-live="polite" className="flex-1">
                <NoticeText isVisible={isVisible} />
            </View>
            <RetryButton isVisible={isVisible} onRetry={onRetry} />
        </View>
    )
}

function NoticeText({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <Text className="text-sm text-foreground">
            The server could not be asked if this link is still open.
        </Text>
    )
}

function RetryButton({ isVisible, onRetry }: NoticeProps) {
    if (!isVisible) return null
    return (
        <Button variant="outline" className="min-h-11" onPress={onRetry}>
            <ButtonText>Try again</ButtonText>
        </Button>
    )
}

function Loading() {
    return (
        <View className="flex-1 bg-background">
            <DocumentTitle title="Shared file" includeOrg={false} />
            <HeaderBar title="Shared file" />
            <LoadingState message="Loading the shared file…" />
        </View>
    )
}

function NotYetOpen({ error, onRetry }: { error: Error | null; onRetry: () => void }) {
    if (error === null) return <Loading />
    return (
        <Message
            icon={CloudOff}
            title="Could not open this link"
            text={errorToString(error, 'The server could not answer. Try again in a moment.')}
        >
            <Button className="min-h-11" onPress={onRetry}>
                <ButtonText>Try again</ButtonText>
            </Button>
        </Message>
    )
}

function Refused({ status }: { status: number }) {
    // Also a link that can open again. The server does not say why a link is not open
    const isGone = status === 410
    return (
        <Message
            icon={Link2Off}
            title={isGone ? 'Link not available' : 'Link not found'}
            text={
                isGone
                    ? 'This link is not open now. Open it again later, or ask the person who sent it.'
                    : 'This link does not exist, or the file was removed.'
            }
        />
    )
}

interface MessageProps {
    icon: LucideIcon
    title: string
    text: string
    children?: ReactNode
}

function Message({ icon: Icon, title, text, children }: MessageProps) {
    const color = useThemeColor('muted-foreground')
    return (
        <View className="flex-1 items-center justify-center gap-4 bg-background p-6">
            <DocumentTitle title={title} includeOrg={false} />
            <Icon size={64} color={color} />
            <Text
                role="heading"
                aria-level={1}
                className="text-center text-xl font-semibold text-foreground"
            >
                {title}
            </Text>
            <Text role="alert" className="max-w-sm text-center text-muted-foreground">
                {text}
            </Text>
            {children}
        </View>
    )
}
