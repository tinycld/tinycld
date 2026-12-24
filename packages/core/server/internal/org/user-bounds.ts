import { hooks, reject } from 'ferrobase:server'
import { isSame } from '@tinycld/core/server/internal/audit/diff'
import { type AvatarTextField, isAvatarText } from '@tinycld/core/shared/lib/avatar'

// Server code can read only whole rows of `users`. So one user with very large texts would stop each read that has their
// row, such as the list of persons, for everybody. Ferrobase itself bounds the name, the email, the username and the role.

type AvatarTexts = { readonly [field in AvatarTextField]?: string | null }

/** For the user. */
const REFUSALS: Readonly<Record<AvatarTextField, string>> = {
    avatar_crop: 'The position of the photo is not correct. Set it again.',
    avatar_color: 'Choose one of the colors.',
    avatar_emoji: 'Choose one emoji.',
}
const FIELDS = Object.keys(REFUSALS) as AvatarTextField[]

/** A text that is the same in `old` stays, so that a wrong one that is stored already does not stop another change. */
function checkTexts(record: AvatarTexts, old?: AvatarTexts): void {
    for (const field of FIELDS) {
        const text = record[field] ?? null
        if (text === null || text === old?.[field] || isAvatarText(field, text)) continue
        throw reject(`${field}_invalid`, REFUSALS[field], { field })
    }
}

/** For the JSON of `metadata`, which the server code of all packages shares. */
const METADATA_BYTES = 16 * 1024

const bytesOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength

/** The comparison comes last: only a value that is too large needs it. The refusal is for the developer of a package. */
function checkMetadata(metadata: unknown, old?: unknown): void {
    if (metadata === null || metadata === undefined) return
    const bytes = bytesOf(metadata)
    if (bytes <= METADATA_BYTES || isSame(metadata, old)) return
    const message = `The metadata of a user has ${METADATA_BYTES} bytes of JSON at most, and this value has ${bytes}.`
    throw reject('metadata_too_large', message, { field: 'metadata' })
}

hooks.before('users', 'create', ({ record }) => {
    checkTexts(record)
    checkMetadata(record.metadata)
})
hooks.before('users', 'update', ({ record, old }) => {
    checkTexts(record, old)
    checkMetadata(record.metadata, old.metadata)
})

/** The longest name of a package that Ferrobase permits. */
const PACKAGE_NAME_LENGTH = 32

function checkPackage(pkg: string, old?: string): void {
    if (pkg === old || pkg.length <= PACKAGE_NAME_LENGTH) return
    const message = `The name of an app has ${PACKAGE_NAME_LENGTH} characters at most.`
    throw reject('pkg_invalid', message, { field: 'pkg' })
}

hooks.before('core/org_pkg_access', 'create', ({ record }) => checkPackage(record.pkg))
hooks.before('core/org_pkg_access', 'update', ({ record, old }) =>
    checkPackage(record.pkg, old.pkg)
)
