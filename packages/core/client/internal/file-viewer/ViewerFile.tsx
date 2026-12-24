import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import type { PreviewProps } from '@tinycld/core/client/file-viewer/types'
import { fileKeyOf } from '@tinycld/core/client/internal/file-viewer/file-key'
import { PreviewFailure } from '@tinycld/core/client/internal/file-viewer/PreviewFailure'
import { useViewerAddress } from '@tinycld/core/client/internal/file-viewer/use-viewer-address'
import { useFileUrl } from '@tinycld/core/client/lib/use-file-url'
import { Fragment, type ReactNode } from 'react'

interface ViewerFileProps extends Pick<PreviewProps, 'source' | 'onDownload'> {
    /**
     * Draws the file. It calls `onFail` when `url` does not load. A viewer that reads the file for a long time, such as a
     * player, calls `onLoad` too: a failure long after it gets a new address each time.
     */
    children: (file: { url: string; onLoad: () => void; onFail: () => void }) => ReactNode
}

type AddressProps = ViewerFileProps & { address: Parameters<typeof useViewerAddress>[0] }

/**
 * Gives the address of a file to a viewer. While there is none, and after a failure, it shows its own content. A new address
 * mounts the content again, so a viewer with a state that must stay (the place in a video) keeps it above this component.
 */
export function ViewerFile(props: ViewerFileProps) {
    const { url, renewUrl } = props.source
    // Another file must not have the address that `useViewerAddress` keeps for this one
    const key = fileKeyOf(props.source)
    if (url === undefined) return <StoredFile key={key} {...props} />
    const address = {
        url,
        isError: false,
        renew: renewUrl,
        // The page of a share gets a new address each 9 minutes. The card of a broken file must stay
        isRetryByHand: renewUrl !== undefined,
    }
    return <AddressedFile key={key} {...props} address={address} />
}

// A component of its own: `useFileUrl` throws on the page of a share, which has no user
function StoredFile(props: ViewerFileProps) {
    return <AddressedFile {...props} address={useFileUrl(props.source.fileId)} />
}

function AddressedFile({ address, children, ...file }: AddressProps) {
    const { state, url, key, onLoad, onFail, retry } = useViewerAddress(address)
    if (state === 'failed') return <PreviewFailure {...file} onRetry={retry} />
    if (url === null) return <LoadingState />
    return <Fragment key={key}>{children({ url, onLoad, onFail })}</Fragment>
}
