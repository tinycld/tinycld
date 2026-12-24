import type { PreviewContribution } from '@tinycld/core/client/file-viewer/types'

const ORDER = 'application/x-order'

const contribution: PreviewContribution = {
    previews: { [ORDER]: { load: () => import('./OrderPreview') } },
    renderedHtml: { [ORDER]: ({ fileId }) => `/api/filestub/render/${fileId}` },
}
export default contribution
