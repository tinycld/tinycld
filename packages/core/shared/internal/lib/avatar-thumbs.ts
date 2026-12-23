// It imports nothing: the build of a schema refuses each import text that begins with `@tinycld/`.

/**
 * The thumbnails of `users.avatar` and of the logo of the organization. The first one is the center square, for a picture
 * with no crop. The other two are not cut, and their short side is 256 px: one for a tall picture and one for a wide one.
 * That is enough for each circle, on a dense screen too.
 */
export const AVATAR_THUMBS = ['256x256', '256x0', '0x256'] as const
