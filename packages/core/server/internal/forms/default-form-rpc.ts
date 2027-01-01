import { reject, rpc } from 'ferrobase:server'
import { ensureDefaultForm } from '@tinycld/core/server/internal/forms/default-form'
import { formHost } from '@tinycld/core/server/internal/forms/hosts'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

const argsSchema = z.object({ host: z.string() })

// The server makes a default form when a client first needs it, because it runs no code of a package at its start.
// The server refuses a call with no user. Each user may call it, also a guest.
export const ensureDefaultFormCall = rpc.define(
    'core.ensureDefaultForm',
    async (args: { host: string }, ctx) => {
        const { success, data } = argsSchema.safeParse(args)
        if (!success) throw reject('bad_arguments', 'This form cannot be made.')
        const host = formHost(data.host)
        if (host === undefined) {
            throw reject('unknown_host', 'No installed package provides this form host.', {
                field: 'host',
            })
        }
        // Most calls find the form. A transaction takes the one writer of the server, so a plain read comes first
        const [current] = await ctx.db.find('core/forms', {
            where: { host: { _eq: host.key }, is_default: { _eq: true } },
            fields: ['id'],
            limit: 1,
        })
        if (current !== undefined) return { form: current.id }
        // A guest reads the forms and may not write them. The call writes only when the host has no default form, and
        // the caller chooses nothing but a host of an installed package.
        const form = await ctx.admin.db.transaction(tx => ensureDefaultForm(tx, host))
        return { form }
    }
)
