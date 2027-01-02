import { defineSeed } from '@ferrobase/client/seed'

// More than the rows of one query of the picker
const BULK = 1050

/**
 * Only for `rule-picker.spec.ts`: gizmos with titles to pick, and two rules that name records which the UI cannot make a
 * rule name: one that the owner of the rule cannot read, and one that is gone. `test-manygizmos` has more gizmos.
 */
export default defineSeed(async ctx => {
    const isMany = ctx.env === 'test-manygizmos'
    const isWatched = ctx.env === 'test-watchedgizmos'
    if (ctx.env !== 'test-picker' && !isMany && !isWatched) return
    const owner = await ctx.users.get('user@tinycld.org')
    const other = await ctx.users.get('collaborator@tinycld.org')
    if (owner === null || other === null) throw new Error('the seed of core made no users')
    const gizmo = async (key: string, title: string, values: object = {}) => {
        const id = ctx.id(key)
        await ctx.put('automationstub/gizmos', { id, title, owner: owner.id, ...values })
        return id
    }
    const alpha = await gizmo('alpha', 'Alpha gizmo')
    // A gizmo of another person that the user watches: the user reads it and cannot change it
    if (isWatched) {
        await gizmo('watched', 'Watched gizmo', { owner: other.id, watcher: owner.id, twin: alpha })
        return
    }
    const beta = await gizmo('beta', 'Beta gizmo')
    if (isMany) {
        // Two with one title, which only their twins tell apart
        await gizmo('copy-a', 'Copy gizmo', { twin: alpha })
        await gizmo('copy-b', 'Copy gizmo', { twin: beta })
        // A second line in the list, and a title that no other one has
        await gizmo('solo', 'Solo gizmo', { twin: alpha })
        for (let n = 1; n <= BULK; n += 1) {
            const number = String(n).padStart(4, '0')
            await gizmo(`bulk-${number}`, `Bulk gizmo ${number}`)
        }
        // Past the first 1,000 titles
        await gizmo('zulu', 'Zulu gizmo')
        return
    }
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
