import { hooks, reject, routes } from 'ferrobase:server'
import { guardPackageWrites } from '@tinycld/core/server/pkgaccess'
import { provideReportSource, provideShippedReport } from '@tinycld/core/server/reports/registry'
import { shippedReports } from './shipped'
import { sources } from './sources'

guardPackageWrites({ hooks, reject }, 'salesstub', [
    'salesstub/teams',
    'salesstub/sales',
    'salesstub/returns',
])

// The server gives the time of the create, whatever the client sends
hooks.before('salesstub/sales', 'create', ({ record }) => {
    record.created = Date.now()
})

for (const source of sources) provideReportSource({ routes }, source)
for (const report of shippedReports) provideShippedReport(report)
