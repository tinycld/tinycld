/**
 * The address of a thumbnail, from the address of its file. `size` is one of the `thumbs` of the field, such as
 * `200x200`: the server refuses each other one. The signature of a file is also good for its thumbnails.
 */
export function thumbnailAddress(url: string, size: string): string {
    // Not `URL`: the one of React Native cannot change a path
    const queryAt = url.indexOf('?')
    const end = queryAt === -1 ? url.length : queryAt
    return `${url.slice(0, end)}/thumb/${size}${url.slice(end)}`
}
