import { routes } from 'ferrobase:server'
import { formHosts } from '@tinycld/core/server/internal/forms/hosts'
import { CUSTOM_KINDS } from '@tinycld/core/shared/lib/forms/definition'
import type { FormHostDef } from '@tinycld/core/shared/lib/forms/host'

const MAY_READ = ['owner', 'admin', 'member']

// Names each field: a host also has the columns of its collections
function viewOf({ key, label, kinds, builtin }: FormHostDef) {
    return {
        key,
        label,
        // A host with no list allows each kind, so a client need not know that
        kinds: kinds ?? [...CUSTOM_KINDS].sort(),
        builtins: builtin.map(({ key, label, kind, required }) => ({ key, label, kind, required })),
    }
}

// GET /api/core/forms/hosts: what a client with no list of hosts, such as the command line, needs to write a definition
routes.get('/forms/hosts', (_request, ctx) => {
    if (!MAY_READ.includes(ctx.user.role)) {
        return Response.json(
            { error: { code: 'forbidden', message: 'A guest cannot read the form hosts.' } },
            { status: 403 }
        )
    }
    return Response.json({ hosts: formHosts().map(viewOf) })
})
