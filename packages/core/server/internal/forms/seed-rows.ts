import type { SeedContext } from '@ferrobase/client/seed'
import { definitionSchema } from '@tinycld/core/shared/lib/forms/definition'

/**
 * A web form with two answers and their files, for the environment `test-forms`. No client can write an answer. Other
 * environments do not get the rows, so that no other spec sees them.
 */
export async function seedForms(ctx: SeedContext) {
    const form = ctx.id('web-form')
    const field = { page: 'main', width: 'full', required: false, hidden: false }
    await ctx.put('core/forms', {
        id: form,
        host: 'core:web_form',
        name: 'Contact',
        slug: 'contact',
        // As the server stores it, so that a second run changes nothing: the server keeps the parsed definition
        definition: definitionSchema.parse({
            version: 1,
            pages: [{ key: 'main', title: 'Web form' }],
            fields: [
                { ...field, key: 'message', kind: 'text', label: 'Message' },
                {
                    ...field,
                    key: 'attachment',
                    kind: 'file',
                    label: 'Attachment',
                    multiple: false,
                    accept: [],
                    maxSizeMb: 10,
                },
            ],
        }),
        is_default: true,
        archived: false,
        position: 0,
    })
    const publication = ctx.id('web-form-publication')
    await ctx.put('core/form_publications', {
        id: publication,
        form,
        token: 'TestFormPublicationToken00000001',
        enabled: true,
        allowed_domains: '',
        require_pow: false,
        confirmation: 'Thank you.',
        retention_days: 90,
        max_upload_mb: 25,
    })
    const answers = [
        { key: 'web-form-submission', message: 'Please call me back.', client: 'seed-client-1' },
        { key: 'web-form-submission-2', message: 'Please send a price.', client: 'seed-client-2' },
    ]
    for (const { key, message, client } of answers) {
        await ctx.put('core/form_submissions', {
            id: ctx.id(key),
            form,
            publication,
            answers: { message },
            client_id: client,
            created: ctx.clock.at('-1d'),
        })
    }
    // Two files on the first answer: a test can delete single files and still have an answer with a file
    const files = [
        { key: 'web-form-submission-file', answer: 'web-form-submission' },
        { key: 'web-form-submission-file-2', answer: 'web-form-submission' },
        { key: 'web-form-submission-2-file', answer: 'web-form-submission-2' },
    ]
    const text = 'The attachment of a seeded answer.\n'
    for (const { key, answer } of files) {
        const id = ctx.id(key)
        // A second run keeps the stored file: a new upload would change the row each time
        const stored = await ctx.db.get('core/form_submission_files', id)
        const file = stored?.file ?? (await ctx.files.put(text, { name: 'note.txt' })).id
        await ctx.put('core/form_submission_files', {
            id,
            submission: ctx.id(answer),
            field: 'attachment',
            file,
            size: text.length,
            name: 'note.txt',
        })
    }
}
