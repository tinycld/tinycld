import { defineSeed } from '@ferrobase/client/seed'

/**
 * Only for `rule-picker.spec.ts`: gizmos with titles to pick, and two rules that name records which the UI cannot make a
 * rule name: one that the owner of the rule cannot read, and one that is gone.
 */
export default defineSeed(async ctx => {
    if (ctx.env !== 'test-picker') return
    const owner = await ctx.users.get('user@tinycld.org')
    const other = await ctx.users.get('collaborator@tinycld.org')
    if (owner === null || other === null) throw new Error('the seed of core made no users')
    const gizmo = async (key: string, title: string, values: object = {}) => {
        const id = ctx.id(key)
        await ctx.put('automationstub/gizmos', { id, title, owner: owner.id, ...values })
        return id
    }
    await gizmo('alpha', 'Alpha gizmo')
    await gizmo('beta', 'Beta gizmo')
    await gizmo('shared', 'Shared gizmo', { shared: true })
    const secret = await gizmo('secret', 'Secret gizmo', { owner: other.id })

    const rule = (key: string, name: string, values: object) =>
        ctx.put('core/rules', {
            id: ctx.id(key),
            name,
            scope: 'personal',
            owner: owner.id,
            trigger_ref: 'automationstub:gizmo-paired',
            conditions: { match: 'all', groups: [] },
            actions: [{ uid: 'a', ref: 'core:notify', params: { title: 'Paired' } }],
            ...values,
        })
    await rule('hidden', 'Follows a hidden gizmo', {
        actions: [{ uid: 'a', ref: 'automationstub:follow-gizmo', params: { gizmo: secret } }],
    })
    const conditions = [{ field: 'twin', op: 'is', value: ctx.id('gone') }]
    await rule('gone', 'Waits for a gone gizmo', {
        conditions: { match: 'all', groups: [{ match: 'all', conditions }] },
    })
})
