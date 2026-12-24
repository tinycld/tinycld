import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import type { PreviewProps } from '@tinycld/core/client/file-viewer/types'
import { PreviewFailure } from '@tinycld/core/client/internal/file-viewer/PreviewFailure'
import { useViewerAddress } from '@tinycld/core/client/internal/file-viewer/use-viewer-address'
import { useFileUrl } from '@tinycld/core/client/lib/use-file-url'
import { Fragment, type ReactNode } from 'react'

interface ViewerFileProps extends Pick<PreviewProps, 'source' | 'onDownload'> {
    /** Draws the file. It calls `onFail` when `url` does not load. */
    children: (file: { url: string; onFail: () => void }) => ReactNode
}

type AddressProps = ViewerFileProps & { address: Parameters<typeof useViewerAddress>[0] }

/** Gives the address of a file to a viewer. While there is none, and after a failure, it shows its own content. */
export function ViewerFile(props: ViewerFileProps) {
    const { url } = props.source
    if (url === undefined) return <StoredFile {...props} />
    return <AddressedFile {...props} address={{ url, isError: false }} />
}

// A component of its own: `useFileUrl` throws on the page of a share, which has no user
function StoredFile(props: ViewerFileProps) {
    return <AddressedFile {...props} address={useFileUrl(props.source.fileId)} />
}

function AddressedFile({ address, children, ...file }: AddressProps) {
    const { state, url, key, onFail, retry } = useViewerAddress(address)
    if (state === 'failed') return <PreviewFailure {...file} onRetry={retry} />
    if (url === null) return <LoadingState />
    return <Fragment key={key}>{children({ url, onFail })}</Fragment>
}
