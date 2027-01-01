// Prints the table of the gaps. No file holds it: a file of git would get a conflict at each new gap.
//   node scripts/gap-index.mjs [--open] [--switch yes|no|unset] [--lane <lane>]
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { isGapShown, readGaps, tableOf } from './gap-files.mjs'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const { values } = parseArgs({
    options: {
        open: { type: 'boolean' },
        switch: { type: 'string' },
        lane: { type: 'string' },
    },
})
const gaps = readGaps(APP_DIR).flatMap(({ gap }) => (gap ? [gap] : []))
console.log(tableOf(gaps.filter(gap => isGapShown(gap, values))))
