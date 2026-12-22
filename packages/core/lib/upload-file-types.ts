/** A file on the disk of a native device. Only `uploadFileFromUri` makes one. */
export interface LocalFile {
    readonly uri: string
    /** The name for the user. The name in `uri` is often a random one that a picker made. */
    readonly name: string
    readonly type: string
    readonly size: number
}

/**
 * A file to upload. On web it is the `File` of a picker or a drop. On native it is the result of `uploadFileFromUri`,
 * whose bytes stay on the disk until the upload reads them. A blob with a name works on both.
 */
export type UploadFile = (Blob & { readonly name: string }) | LocalFile

/** Gets the number of bytes that left the device, and the size of the file. For an empty file both are 0. */
export type UploadProgress = (sent: number, total: number) => void

/** What the server stored. The write of a record puts `id` in a `file` field. */
export interface UploadedFile {
    id: string
    size: number
    /** The type that the server found in the bytes, which is not always the type of the picker. */
    type: string
    name: string
}
