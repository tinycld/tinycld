// The server code of a package with form hosts: provide each host at the load, bind its hooks, and do for its rows what
// core cannot do, because it does not know their collection.
import { hooks, log, reject } from 'ferrobase:server'
import { formHostHooks, hostRowProblem, provideFormHost } from '@tinycld/core/server/forms'
import { guardPackageWrites } from '@tinycld/core/server/pkgaccess'
// By the npm name, because the app imports this file too: a relative import makes it server code
import { orderHost, widgetHost } from '@tinycld/formsstub/shared/hosts'

guardPackageWrites({ hooks, reject }, 'formsstub', [
    'formsstub/widgets',
    'formsstub/widget_files',
    'formsstub/orders',
    'formsstub/order_lines',
])

const widget = formHostHooks({ reject, log }, provideFormHost(widgetHost))
hooks.before('formsstub/widgets', 'create', widget.create)
hooks.before('formsstub/widgets', 'update', widget.update)

const order = provideFormHost(orderHost)
const orderHooks = formHostHooks({ reject, log }, order)
hooks.before('formsstub/orders', 'create', orderHooks.create)
hooks.before('formsstub/orders', 'update', orderHooks.update)

const cents = (value: number) => Math.round(value * 100) / 100

interface Line {
    kind?: string | null
    item?: string | null
    qty?: number | null
    rate?: number | null
    amount?: number | null
}

/** The form checks the cells of a line and computes its amount, and a client can send anything. */
function checkLine(record: Line) {
    record.amount = cents((record.qty ?? 0) * (record.rate ?? 0))
    const problem = hostRowProblem(order, 'lines', { ...record })
    const field = record.kind === 'text' ? 'note' : 'item'
    if (problem !== null) throw reject('invalid_line', problem, { field })
}

hooks.before('formsstub/order_lines', 'create', ({ record }) => checkLine(record))
hooks.before('formsstub/order_lines', 'update', ({ record }) => checkLine(record))

// The subtotal of an order, in the write that changes its lines
hooks.beforeCommit('formsstub/order_lines', async ({ changes, db }) => {
    // A line that moves changes the subtotal of two orders
    const orders = new Set<string>()
    for (const { record, old } of changes) {
        if (record !== null) orders.add(record.parent)
        if (old !== null) orders.add(old.parent)
    }
    for (const id of orders) {
        // The lines of a deleted order go with it
        if ((await db.get('formsstub/orders', id)) === null) continue
        const [lines] = await db.aggregate('formsstub/order_lines', {
            where: { parent: { _eq: id } },
            measures: [{ fn: 'sum', field: 'amount', as: 'subtotal' }],
        })
        // The sum of no rows is null
        await db.update('formsstub/orders', id, {
            subtotal: cents(Number(lines?.values.subtotal ?? 0)),
        })
    }
})
