// It imports nothing: the build of a schema refuses each import text that begins with `@tinycld/`.

/** What a document can embed. No SVG, which can hold a script. */
export const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const
export type LogoType = (typeof LOGO_TYPES)[number]
export const LOGO_MAX_BYTES = 2 * 1024 * 1024

export const isLogoType = (type: string): type is LogoType => LOGO_TYPES.some(name => name === type)
