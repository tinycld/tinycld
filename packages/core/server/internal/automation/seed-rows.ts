import type { SeedContext } from '@ferrobase/client/seed'
import { putRule } from '@tinycld/core/server/internal/automation/seed-rule'

/**
 * Rules and classifier rows for the environment `test-automation`. No client can write a run, a secret, a delivery,
 * a result or a month of spend. The guest owns rows too: a rule that looks only at the owner would show them.
 */
export async function seedAutomation(ctx: SeedContext) {
    await ctx.users.create({
        email: 'guest-automation@tinycld.org',
        username: 'guest-automation',
        name: 'Automation Guest',
        role: 'guest',
        password: 'TestUser1234!',
    })
    const userId = async (email: string) => {
        const found = await ctx.users.get(email)
        if (found === null) throw new Error(`the seed made no user ${email}`)
        return found.id
    }
    const owner = await userId('user@tinycld.org')
    const member = await userId('collaborator@tinycld.org')
    const guest = await userId('guest-automation@tinycld.org')

    const rules = [
        { key: 'member', name: 'Seeded rule of a member', scope: 'personal', owner: member },
        { key: 'org', name: 'Seeded rule of the organization', scope: 'org', owner },
        { key: 'guest', name: 'Seeded rule of a guest', scope: 'personal', owner: guest },
        // An admin who became a member can still own one
        {
            key: 'org-of-member',
            name: 'Seeded organization rule of a member',
            scope: 'org',
            owner: member,
        },
    ] as const
    for (const { key, ...rule } of rules) {
        const id = ctx.id(`automation-rule-${key}`)
        await putRule(ctx, {
            id,
            ...rule,
            trigger_ref: 'core:manual',
            trigger_config: {},
            conditions: { match: 'all', groups: [] },
            actions: [{ uid: 'a1', ref: 'core:notify', params: { title: 'Seeded' } }],
            // The seed must not start a rule
            enabled: false,
        })
        await ctx.put('core/rule_runs', {
            id: ctx.id(`automation-run-${key}`),
            rule: id,
            trigger_pkg: 'core',
            fired_at: ctx.clock.at('-1d'),
            matched: true,
            trigger_summary: {},
            results: [],
        })
    }
    await ctx.put('core/rule_secrets', {
        id: ctx.id('automation-secret'),
        rule: ctx.id('automation-rule-member'),
        action_uid: 'a1',
        value: 'not a real secret',
    })
    await ctx.put('core/webhook_deliveries', {
        id: ctx.id('automation-delivery'),
        source: 'widgets',
        delivery_id: 'seeded-delivery',
        event: 'order.paid',
        body: '{}',
        received_at: ctx.clock.at('-1d'),
    })

    const label = ctx.id('automation-shared-label')
    await ctx.put('core/labels', { id: label, name: 'Seeded', color: 'red', scope: 'shared' })
    const option = ctx.id('automation-option')
    await ctx.put('core/classifier_labels', {
        id: option,
        app: 'seeded',
        name: 'Seeded option',
        label,
        assign_when: 'The record is about a seed.',
    })
    await ctx.put('core/classifier_labels', {
        id: ctx.id('automation-option-guest'),
        app: 'seeded',
        name: 'Option of a guest',
        label,
        assign_when: 'The record is about a guest.',
        user: guest,
    })
    for (const [key, user] of Object.entries({ owner, member, guest })) {
        await ctx.put('core/classifications', {
            id: ctx.id(`automation-classification-${key}`),
            app: 'seeded',
            collection: 'widgets/orders',
            record_id: ctx.id('automation-order'),
            user,
            classifier_label: option,
            label_name: 'Seeded option',
            confidence: 0.9,
            probabilities: { 'Seeded option': 0.9 },
            stage: 'metadata',
            created: ctx.clock.at('-1d'),
        })
    }
    await ctx.put('core/classifier_usage', {
        id: ctx.id('automation-usage'),
        month: ctx.clock.day.slice(0, 7),
        cost_usd: 0.25,
        calls: 3,
    })
}
