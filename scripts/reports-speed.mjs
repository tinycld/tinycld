// Measures the speed of the reports, in a quiet window: `FERROBASE_BIN=<release build> node scripts/reports-speed.mjs`.
// It prints the lines for the tables of `docs/v1/reports-baseline.md`. A missed limit gives exit code 1.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { loadavg, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const app = resolve(import.meta.dirname, '..')
const TEST = 'packages/core/server/internal/reports/speed.test.ts'

if (!process.env.FERROBASE_BIN) {
    console.error('Set FERROBASE_BIN to a release build of the server.')
    process.exit(2)
}
const directory = mkdtempSync(join(tmpdir(), 'tinycld-reports-speed-'))
const times = join(directory, 'times.jsonl')
console.log(`Load before: ${loadavg()[0].toFixed(1)}`)
const { status } = spawnSync('pnpm', ['exec', 'vitest', 'run', TEST, '--maxWorkers=1'], {
    cwd: app,
    stdio: 'inherit',
    env: { ...process.env, REPORTS_SCALE: '1', REPORTS_TIMES: times },
})
const lines = existsSync(times) ? readFileSync(times, 'utf8').trim().split('\n') : []
console.log(
    '\n| Case | Limit, ms | v1, median of 5, ms | Slowest, ms | Load |\n|---|---|---|---|---|'
)
for (const line of lines) {
    const { case: name, limit, median, times: all, load } = JSON.parse(line)
    const slowest = Math.max(...all)
    console.log(`| ${name} | ${limit ?? 'none'} | ${median} | ${slowest} | ${load.toFixed(1)} |`)
}
console.log(`\nLoad after: ${loadavg()[0].toFixed(1)}`)
rmSync(directory, { recursive: true, force: true })
process.exit(status ?? 1)
