import type { PreviewContribution } from '@tinycld/core/client/file-viewer/types'

const ORDER = 'application/x-order'

const contribution: PreviewContribution = {
    previews: { [ORDER]: { load: () => import('./OrderPreview') } },
    renderedHtml: {
        [ORDER]: ({ fileId }, options) =>
            `/api/filestub/render/${fileId}?${new URLSearchParams(options)}`,
    },
}
export default contribution
