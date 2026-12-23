// The source of an image of a stored file, as markdown and a shared document keep it. It has only the id of the
// file: a signed URL has an end and is for one reader, and the address of the server can change. A view gets the
// address that it can show from `fileUrl` of `useFiles()`.

const FILES_PATH = '/api/files/'
const SOURCE = /^\/api\/files\/([A-Za-z0-9_-]+)$/

/** The id of the file, or null for each other source: another host, a query, a thumbnail or data. */
export function fileIdOf(src: string): string | null {
    return SOURCE.exec(src)?.[1] ?? null
}

export function fileSrc(id: string): string {
    return `${FILES_PATH}${id}`
}
