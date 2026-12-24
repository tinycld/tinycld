import { BaseSequencer, type TestSpecification } from 'vitest/node'

/**
 * The division of Vitest, which says what it did. `scripts/check.mjs` needs the line: a shard without it is a failure.
 * The config has `passWithNoTests`, so without the error a shard with no file would pass.
 */
export class ShardSequencer extends BaseSequencer {
    async shard(files: TestSpecification[]) {
        const own = await super.shard(files)
        const { shard } = this.ctx.config
        const name = `shard ${shard?.index}/${shard?.count}`
        if (own.length === 0) throw new Error(`${name} has none of the ${files.length} test files`)
        this.ctx.logger.log(`${name}: ${own.length} of ${files.length} test files`)
        return own
    }
}
