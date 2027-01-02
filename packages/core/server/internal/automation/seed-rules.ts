import type { SeedContext } from '@ferrobase/client/seed'
import { putRule } from '@tinycld/core/server/internal/automation/seed-rule'

/** More than one page of the history. */
const OLD_RUNS = 25

/** Fixed, because `rules.spec.ts` opens the address of this rule, as a notification does. */
const LINKED_RULE = '01JRVE5SEEDEDRVE000000000A'

/**
 * Two rules with a history, the notification of one of them, and two labels, for the environment `test-rules`. No client
 * can write a run, and a test cannot make a run that fails, or one that has no end, by itself. Other environments do not
 * get the rows.
 */
export async function seedRules(ctx: SeedContext) {
    const owner = await ctx.users.get('user@tinycld.org')
    if (owner === null) throw new Error('the seed made no user user@tinycld.org')
    const rule = async (id: string, name: string, failed: number) => {
        await putRule(ctx, {
            id,
            name,
            // Each trigger of core with a record is only for the organization
            scope: 'org',
            owner: owner.id,
            trigger_ref: 'core:user-added',
            trigger_config: {},
            conditions: {
                match: 'all',
                groups: [
                    {
                        match: 'all',
                        conditions: [{ field: 'name', op: 'contains', value: 'Seeded' }],
                    },
                ],
            },
            actions: [
                { uid: 'a1', ref: 'core:notify', params: { title: 'Welcome {{name}}' } },
                {
                    uid: 'a2',
                    ref: 'core:send-email',
                    params: { to: '{{email}}', subject: 'Welcome', body: 'Hello' },
                },
            ],
            // A new user of a spec must not start it
            enabled: false,
            failed_runs: failed,
        })
        return id
    }
    for (const color of ['blue', 'green']) {
        await ctx.put('core/labels', {
            id: ctx.id(`rules-label-${color}`),
            name: `Seeded ${color}`,
            color: '#336699',
            scope: 'shared',
        })
    }
    const withHistory = await rule(ctx.id('rules-history'), 'Seeded history', 3)
    const linked = await rule(LINKED_RULE, 'Seeded organization rule', 0)

    const run = (key: string, at: `-${string}`, fields: Record<string, unknown>) =>
        ctx.put('core/rule_runs', {
            id: ctx.id(`rules-run-${key}`),
            rule: withHistory,
            trigger_pkg: 'core',
            fired_at: ctx.clock.at(at),
            finished_at: ctx.clock.at(at),
            matched: true,
            trigger_summary: { name: 'Seeded Person', email: 'seeded@example.com', role: 'member' },
            results: [],
            ...fields,
        })
    await run('running', '-1h', { finished_at: null, matched: false })
    await run('failed', '-2h', {
        error: 'The email was not sent.',
        results: [
            { ref: 'core:notify', status: 'ok' },
            { ref: 'core:send-email', status: 'error', message: 'The mail server said no.' },
        ],
        collection: 'users',
        record_id: owner.id,
    })
    await run('skipped', '-3h', {
        results: [
            { ref: 'core:notify', status: 'ok' },
            { ref: 'core:send-email', status: 'skipped', message: 'There is no address.' },
        ],
    })
    await run('unmatched', '-4h', { matched: false })
    for (let day = 1; day <= OLD_RUNS; day++) {
        await run(`old-${day}`, `-${day}d`, { results: [{ ref: 'core:notify', status: 'ok' }] })
    }
    await run('org', '-1d', { rule: linked })
    // Its address is that of the notification which the server sends after 20 failed runs
    await ctx.put('core/notifications', {
        id: ctx.id('rules-notification'),
        user: owner.id,
        type: 'automation',
        package: 'core',
        title: 'A rule was turned off',
        path: `/a/settings/rules?rule=${linked}`,
        is_read: false,
        is_dismissed: false,
        created_at: ctx.clock.at('-1d'),
    })
}
