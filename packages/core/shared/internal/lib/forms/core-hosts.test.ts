import { defineSchema } from '@ferrobase/client/schema'
import { forms } from '@tinycld/core/schema/forms'
import { hostDefListSchema } from '@tinycld/core/shared/lib/forms/host'
import { describe, expect, it } from 'vitest'
import { CORE_FORM_HOSTS } from './core-hosts'

const [webForm] = hostDefListSchema.parse(CORE_FORM_HOSTS)
const { collections } = defineSchema(forms).compiled
const fieldsOf = (name: keyof typeof forms) => Object.keys(collections[name]?.fields ?? {})

// A custom field can then never take the name of a column, and the server finds each collection by its address
describe('the web form host of core', () => {
    it('names the address and each column of its collection', () => {
        expect(webForm?.collection).toBe('core/form_submissions')
        expect(webForm?.columns).toEqual(['id', ...fieldsOf('form_submissions')])
        expect(webForm?.columns).toContain(webForm?.fieldsColumn)
        expect(webForm?.columns).toContain(webForm?.formColumn)
    })

    it('names the address and the columns of its file collection', () => {
        const files = webForm?.files
        expect(files?.collection).toBe('core/form_submission_files')
        const fields = fieldsOf('form_submission_files')
        for (const column of [
            files?.recordColumn,
            files?.fieldColumn,
            files?.sizeColumn,
            files?.uploaderColumn,
            files?.nameColumn,
            files?.fileColumn,
        ]) {
            expect(fields).toContain(column)
        }
    })
})
