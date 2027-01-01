import {
    CORE_AUTOMATION,
    CORE_PKG_SLUG,
} from '@tinycld/core/shared/internal/lib/automation/core-defs'
import { validateDefinitions } from '@tinycld/core/shared/internal/lib/automation/schemas'
import { describe, expect, it } from 'vitest'

const triggerOf = (id: string) => CORE_AUTOMATION.triggers?.find(trigger => trigger.id === id)
const actionOf = (id: string) => CORE_AUTOMATION.actions?.find(action => action.id === id)

describe('CORE_AUTOMATION', () => {
    it('is a valid definition set (synthetic triggers allowed for core)', () => {
        expect(
            validateDefinitions(CORE_PKG_SLUG, CORE_AUTOMATION, { allowSynthetic: true })
        ).toEqual([])
    })

    it('declares the built-in triggers and actions', () => {
        expect(CORE_AUTOMATION.triggers?.map(({ id }) => id)).toEqual([
            'schedule',
            'manual',
            'user-added',
            'mentioned-in-comment',
            'form-submitted',
        ])
        expect(CORE_AUTOMATION.actions?.map(({ id }) => id)).toEqual([
            'apply-label',
            'notify',
            'post-webhook',
            'send-email',
        ])
    })

    it("marks send-email's recipient, so web forms can refuse one filled from a form", () => {
        const to = actionOf('send-email')?.params?.find(param => param.key === 'to')
        expect(to).toMatchObject({ recipient: true })
    })

    it('marks only the signing secret of post-webhook as a secret', () => {
        const secrets = CORE_AUTOMATION.actions?.flatMap(({ id, params = [] }) =>
            params
                .filter(param => 'secret' in param && param.secret)
                .map(({ key }) => `${id}.${key}`)
        )
        expect(secrets).toEqual(['post-webhook.secret'])
    })

    it('declares the web form trigger on submissions, exposing only the time', () => {
        expect(triggerOf('form-submitted')).toMatchObject({
            collection: 'core/form_submissions',
            on: 'create',
            fields: [{ key: 'created', label: 'Sent at' }],
        })
    })

    // Three of the four have a read rule, and the definition shows a field that it names
    it('user-added names these fields of a user and no more', () => {
        expect(triggerOf('user-added')).toMatchObject({
            collection: 'users',
            on: 'create',
            fields: ['name', 'username', 'email', { key: 'role', label: 'Role' }],
        })
    })

    it('apply-label writes an assignment from the context', () => {
        expect(actionOf('apply-label')).toMatchObject({
            kind: 'record-op',
            collection: 'core/label_assignments',
            op: {
                type: 'create',
                set: {
                    label: { param: 'label' },
                    record_id: { context: 'record-id' },
                    collection: { context: 'collection' },
                    user: { context: 'owner' },
                },
            },
        })
    })
})
