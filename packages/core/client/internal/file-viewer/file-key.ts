import type { FilePreviewSource } from '@tinycld/core/client/file-viewer/types'

/**
 * The text that says which file a source is. An address that can be renewed does not say it: a video that plays would
 * start again at each new one.
 */
export const fileKeyOf = ({ url, fileId, renewUrl }: FilePreviewSource): string =>
    renewUrl === undefined ? (url ?? fileId) : fileId
