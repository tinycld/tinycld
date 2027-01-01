// A publication is the public link of a web form. The hooks run for every write, also one with full authority, and the
// public routes find the form of a link with `livePublication`.
import {
    hooks,
    isAllowedFrameOrigin,
    log,
    type ReadDb,
    type Rec,
    reject,
    type Tx,
} from 'ferrobase:server'
import { formHost } from '@tinycld/core/server/internal/forms/hosts'
import { storedDefinition } from '@tinycld/core/server/internal/forms/stored-definition'
import { hasRows } from '@tinycld/core/server/internal/has-rows'
import { definitionProblems } from '@tinycld/core/shared/internal/lib/forms/check-definition'
import { WEB_FORM_HOST_KEY } from '@tinycld/core/shared/internal/lib/forms/core-hosts'
import { shortName } from '@tinycld/core/shared/internal/lib/forms/messages'
import {
    PUBLICATION_DEFAULTS,
    publicationSchema,
} from '@tinycld/core/shared/internal/lib/web-forms/publication-schema'
import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import type { z } from 'zod'

type Publication = Rec<'core/form_publications'>
/** What a public route needs of a publication. */
type LiveRow = Pick<
    Publication,
    'id' | 'form' | 'enabled' | 'confirmation' | 'require_pow' | 'max_upload_mb'
>
type Row = Record<string, unknown>

export interface LivePublication {
    publication: LiveRow
    form: Rec<'core/forms'>
    definition: FormDefinition
}

const TOKEN_LENGTH = 32
const TOKEN_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
// The bytes from here would give the first characters of the list more often than the others
const BYTE_LIMIT = 256 - (256 % TOKEN_CHARS.length)
/** A text with only the characters that a token has. */
export const TOKEN_SHAPE = new RegExp(`^[${TOKEN_CHARS}]+$`)

function newToken() {
    let token = ''
    while (token.length < TOKEN_LENGTH) {
        for (const byte of crypto.getRandomValues(new Uint8Array(TOKEN_LENGTH - token.length))) {
            if (byte < BYTE_LIMIT) token += TOKEN_CHARS[byte % TOKEN_CHARS.length]
        }
    }
    return token
}

/** The value as the rule of the form stores it, or the refusal with the text of that rule. */
function checked<T>(schema: z.ZodType<T>, value: unknown, reason: string, field: string): T {
    const result = schema.safeParse(value)
    if (result.success) return result.data
    const [issue] = result.error.issues
    throw reject(reason, issue?.message ?? 'This value is not valid.', { field })
}

/** Gives each empty value its default, checks each value and normalizes the sites. */
async function prepare(record: Publication, db: Tx) {
    const { allowedDomains, confirmation, retentionDays, maxUploadMb } = publicationSchema.shape
    record.retention_days = checked(
        retentionDays,
        record.retention_days || PUBLICATION_DEFAULTS.retentionDays,
        'out_of_range',
        'retention_days'
    )
    record.max_upload_mb = checked(
        maxUploadMb,
        record.max_upload_mb || PUBLICATION_DEFAULTS.maxUploadMb,
        'out_of_range',
        'max_upload_mb'
    )
    record.confirmation = checked(
        confirmation,
        record.confirmation.trim() || PUBLICATION_DEFAULTS.confirmation,
        'invalid_confirmation',
        'confirmation'
    )
    record.allowed_domains = checked(
        allowedDomains,
        record.allowed_domains,
        'invalid_origin',
        'allowed_domains'
    )
    const form = await db.get('core/forms', record.form)
    if (form?.host !== WEB_FORM_HOST_KEY) {
        throw reject('not_web_form', 'Only a web form can have a public link.', { field: 'form' })
    }
}

/**
 * Refuses a site that this server cannot let show a page in a frame. Stored, it would be left out of the frame rule of
 * the form, so that the site shows nothing.
 */
function refuseUnframable(sites: string) {
    const site = sites
        .split(' ')
        .filter(Boolean)
        .find(origin => !isAllowedFrameOrigin(origin))
    if (site === undefined) return
    // The server gives one answer for both causes. With https it takes this site, so only the scheme is in the way
    const isOnlyHttp =
        site.startsWith('http://') && isAllowedFrameOrigin(site.replace('http://', 'https://'))
    const text = isOnlyHttp
        ? `"${site}" uses http, but this server uses https. Write its address with https://, or remove it.`
        : `"${site}" is on the same site as this server, so it cannot show the form. Use a website on another site, or remove it.`
    throw reject('invalid_origin', text, { field: 'allowed_domains' })
}

/** The place of a problem of a definition as the person sees it in the editor. The path is `definition.<path>`. */
function placeOf(definition: unknown, path: string) {
    const [, part, at] = path.split('.')
    const { fields, pages } = (definition ?? {}) as { fields?: unknown; pages?: unknown }
    const nameOf = (list: unknown, isIt: (item: Row, index: number) => boolean) => {
        // A stored definition can be anything
        const items: (Row | null)[] = Array.isArray(list) ? list : []
        const found = items.find((item, index) => item && isIt(item, index))
        const name = found?.label ?? found?.title
        return typeof name === 'string' && name !== '' ? `In "${shortName(name)}": ` : ''
    }
    if (part === 'defaults') return nameOf(fields, field => field.key === at)
    if (part === 'fields') return nameOf(fields, (_, index) => index === Number(at))
    if (part === 'pages') return nameOf(pages, (_, index) => index === Number(at))
    return part === 'rules' && at !== undefined ? `In rule ${Number(at) + 1}: ` : ''
}

/**
 * A first link needs a form that a save would take now. A rename or an archive does not check the definition, so a
 * stored one can be invalid. A link that exists stays as it is.
 */
async function refuseInvalidForm(formId: string, db: Tx) {
    const form = await db.get('core/forms', formId)
    const host = form === null ? undefined : formHost(form.host)
    if (form === null || host === undefined) return
    const { definition, problems } = definitionProblems(form.definition, host)
    if (definition !== null) return
    const [[path, text], ...others] = Object.entries(problems)
    const problem = text.replace(/\.$/, '')
    const more = others.length > 0 ? ` (and ${others.length} more)` : ''
    throw reject(
        'invalid_definition',
        `This form has an error. ${placeOf(form.definition, path)}${problem}${more}. Open the form in the editor, correct it and save it. Then make the link.`,
        { field: 'form' }
    )
}

// A user never chooses a token. Server code with full authority may set one: a seed gives its own, so that a test knows
// the link, also at a second run after a user took a new one.
hooks.before('core/form_publications', 'create', async ({ record, authority, db }) => {
    if (authority === 'user' || record.token === '') record.token = newToken()
    await prepare(record, db)
    refuseUnframable(record.allowed_domains)
    await refuseInvalidForm(record.form, db)
})

hooks.before('core/form_publications', 'update', async ({ record, old, authority, db }) => {
    // The answers of a link stay with its form, and the delete of another form could not take them with it
    if (record.form !== old.form) {
        throw reject(
            'form_immutable',
            'A link stays with its form. Make a link for the other form.',
            { field: 'form' }
        )
    }
    // Empty asks for a new one
    if (record.token === '') {
        record.token = newToken()
    } else if (authority === 'user' && record.token !== old.token) {
        throw reject(
            'token_server_owned',
            'The server sets the token of a link. Send an empty token to make a new one.',
            { field: 'token' }
        )
    }
    await prepare(record, db)
    // The public URL can change after a save. A list that stays must not stop another change, such as turning off
    if (record.allowed_domains !== old.allowed_domains) refuseUnframable(record.allowed_domains)
})

// The relation of a submission refuses this too, with a text for no person
hooks.before('core/form_publications', 'delete', async ({ record, db }) => {
    if (await hasRows(db, 'core/form_submissions', { publication: { _eq: record.id } })) {
        throw reject(
            'publication_has_submissions',
            'This link has submissions, so it cannot be deleted. Turn it off instead.',
            { field: 'id' }
        )
    }
})

/**
 * The publication of a link, with its form and the definition. Null for an unknown token, a publication that is off, an
 * archived form, a form of another host, and a definition that cannot be read.
 */
export async function livePublication(db: ReadDb, token: string): Promise<LivePublication | null> {
    if (token === '') return null
    const [publication] = await db.find('core/form_publications', {
        where: { token: { _eq: token } },
        fields: ['form', 'enabled', 'confirmation', 'require_pow', 'max_upload_mb'],
        limit: 1,
    })
    if (publication === undefined || !publication.enabled) return null
    const form = await db.get('core/forms', publication.form)
    if (form === null || form.archived || form.host !== WEB_FORM_HOST_KEY) return null
    const host = formHost(form.host)
    const definition = host === undefined ? null : storedDefinition(form.definition, host)
    if (definition === null) {
        log.warn('forms.publication', 'unreadable', { form: form.id })
        return null
    }
    return { publication, form, definition }
}
