import type { SeedContext } from '@ferrobase/client/seed'

/**
 * A web form with one answer and its file, for the environment `test-forms`. No client can write an answer. Other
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
        definition: {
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
            rules: [],
            defaults: {},
            submit: { required: [] },
        },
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
    const submission = ctx.id('web-form-submission')
    await ctx.put('core/form_submissions', {
        id: submission,
        form,
        publication,
        answers: { message: 'Please call me back.' },
        client_id: 'seed-client-1',
        created: ctx.clock.at('-1d'),
    })
    const id = ctx.id('web-form-submission-file')
    const text = 'The attachment of the seeded answer.\n'
    // A second run keeps the stored file: a new upload would change the row each time
    const stored = await ctx.db.get('core/form_submission_files', id)
    const file = stored?.file ?? (await ctx.files.put(text, { name: 'note.txt' })).id
    await ctx.put('core/form_submission_files', {
        id,
        submission,
        field: 'attachment',
        file,
        size: text.length,
        name: 'note.txt',
    })
}
