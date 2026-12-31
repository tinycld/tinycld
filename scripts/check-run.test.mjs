import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import {
    cpSync,
    existsSync,
    globSync,
    mkdirSync,
    readFileSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { ShardSequencer } from '../tests/shard-sequencer.ts'
import { steps as allSteps } from './check.mjs'
import {
    APP_WIDE_TESTS,
    OTHER_JOBS,
    runSteps,
    shardArgs,
    shardOutcome,
    stepsOfJob,
    testFilters,
    typesWithLinks,
    withTypes,
} from './check-run.mjs'
import { LOCK_FILE, takeLock } from './clone-lock.mjs'
import { DEV_PID_FILE, holdFixtures, linkedFixtures } from './fixture-links.mjs'
import { tempApp } from './temp-app.mjs'

const ok = () => ({ status: 'ok' })
const quiet = () => {}

const CI_JOBS = ['check-run', ...OTHER_JOBS.values()]

test('the jobs of the CI together run each step of `check` one time', () => {
    assert.deepEqual(stepsOfJob(allSteps, undefined), allSteps)
    const names = steps => steps.map(([name]) => name).sort()
    assert.deepEqual(names(CI_JOBS.flatMap(job => stepsOfJob(allSteps, job))), names(allSteps))
    // A step with a new name would go back to `check-run`, and the other job would have nothing
    for (const [name, job] of OTHER_JOBS) assert.deepEqual(names(stepsOfJob(allSteps, job)), [name])
    assert.throws(() => stepsOfJob(allSteps, 'fruit'), /no step of `check` is in the CI job fruit/)
})

/** The lines of each job of the workflow. */
function jobsOfWorkflow() {
    const workflow = readFileSync(join(import.meta.dirname, '../.github/workflows/ci.yml'), 'utf8')
    const [, ...parts] = workflow.split(/^ {2}([\w-]+):\n/m)
    const jobs = new Map()
    for (let at = 0; at < parts.length; at += 2) jobs.set(parts[at], parts[at + 1])
    return jobs
}

test('the workflow runs the steps of each job, and `check` is green only when each job passed', () => {
    const jobs = jobsOfWorkflow()
    const total = shardsOf(jobs.get('unit-tests')).length
    const commands = new Map([
        // This job also makes the native builds, so it does not start `check`
        ['import-proof', 'node scripts/prove-imports.mjs packages/core/exports'],
        ['unit-tests', `pnpm run check --ci-job unit-tests --shard \${{ matrix.shard }}/${total}`],
    ])
    const required = jobs.get('check')
    assert.match(required, /^ {4}if: always\(\)$/m)
    assert.ok(required.includes(`    needs: [${CI_JOBS.join(', ')}]\n`))
    for (const job of CI_JOBS) {
        const command = commands.get(job) ?? `pnpm run check --ci-job ${job}`
        assert.ok(jobs.get(job).includes(`        run: ${command}\n`), job)
        const variable = job.toUpperCase().replaceAll('-', '_')
        assert.ok(required.includes(`          ${variable}: \${{ needs.${job}.result }}\n`), job)
        assert.ok(required.includes(`          test "$${variable}" = success\n`), job)
    }
})

/** The jobs of the workflow that `name` needs, also through another job. */
function neededBy(jobs, name) {
    const [, needs = ''] = /^ {4}needs: \[?([\w, -]+)\]?$/m.exec(jobs.get(name)) ?? []
    const direct = needs.split(', ').filter(Boolean)
    return new Set([...direct, ...direct.flatMap(job => [...neededBy(jobs, job)])])
}

/** The text of each action of this repo, by its path. */
function actionsOfRepo() {
    const cwd = join(import.meta.dirname, '../.github/actions')
    const paths = globSync('*/action.yml', { cwd })
    return new Map(paths.map(path => [path, readFileSync(join(cwd, path), 'utf8')]))
}

// GitHub gives `success` for such a job when it fails, and hides the failure of such a step
test('no job of the two results, and no action, has `continue-on-error`', () => {
    const isHidden = /^ +(- )?["']?continue-on-error["']?:/m
    const jobs = jobsOfWorkflow()
    const results = ['check', 'e2e-result']
    const needed = new Set(results.flatMap(name => [name, ...neededBy(jobs, name)]))
    for (const name of [...CI_JOBS, 'e2e', 'ferrobase']) assert.ok(needed.has(name), name)
    for (const name of needed) assert.doesNotMatch(jobs.get(name), isHidden, name)

    const actions = actionsOfRepo()
    // The jobs above use these two. A list that found nothing would pass
    for (const name of ['chromium', 'ferrobase']) assert.ok(actions.has(`${name}/action.yml`), name)
    for (const [path, action] of actions) assert.doesNotMatch(action, isHidden, path)
})

/** The shards in the matrix of a job. */
function shardsOf(job) {
    const [, list = ''] = /^ {8}shard: \[([\d, ]+)\]$/m.exec(job) ?? []
    return list.split(', ').map(Number)
}

test('the matrix of each job with shards has each shard one time, up to the total of its command', () => {
    const jobs = [...jobsOfWorkflow()].filter(([, job]) => job.includes('matrix.shard }}/'))
    assert.deepEqual(jobs.map(([name]) => name).sort(), ['e2e', 'unit-tests'])
    for (const [name, job] of jobs) {
        const total = Number(/matrix\.shard }}\/(\d+)$/m.exec(job)?.[1])
        const each = Array.from({ length: total }, (_, at) => at + 1)
        assert.deepEqual(shardsOf(job), each, name)
        assert.match(job, /^ {6}fail-fast: false$/m, name)
    }
})

// The real list of the test files, with the division that Vitest makes in the CI. Vitest loads its config for the list, so
// in a new clone `ferrobase types` must run before this test, as it does in `check`.
test('the shards of the workflow together have each test file one time', async () => {
    const root = join(import.meta.dirname, '..')
    const list = spawnSync('node_modules/.bin/vitest', ['list', '--filesOnly', '--json'], {
        cwd: root,
        encoding: 'utf8',
    })
    assert.equal(list.status, 0, list.stderr)
    const files = JSON.parse(list.stdout).map(({ file, projectName }) => ({
        moduleId: file,
        projectName,
    }))
    const namesOf = specs =>
        specs.map(({ moduleId, projectName }) => `${projectName} ${moduleId}`).sort()
    assert.ok(namesOf(files).some(name => name.startsWith('native ')))
    assert.equal(new Set(files.map(({ moduleId }) => moduleId)).size, files.length)

    const shards = shardsOf(jobsOfWorkflow().get('unit-tests'))
    const divided = shards.map(index => {
        const config = { root, shard: { index, count: shards.length } }
        return new ShardSequencer({ config, logger: { log: quiet } }).shard(files)
    })
    assert.deepEqual(namesOf((await Promise.all(divided)).flat()), namesOf(files))
})

test('a shard with no test file is an error', async () => {
    const shardOf = (index, files) => {
        const config = { root: '/app', shard: { index, count: 2 } }
        return new ShardSequencer({ config, logger: { log: quiet } }).shard(files)
    }
    const files = [{ moduleId: '/app/a.test.ts' }]
    assert.deepEqual(await shardOf(1, files), files)
    await assert.rejects(shardOf(2, files), /shard 2\/2 has none of the 1 test files/)
})

test('a shard is one of its total, and only the job of Vitest has one', () => {
    assert.deepEqual(shardArgs(undefined, undefined), [])
    assert.deepEqual(shardArgs('3/3', 'unit-tests'), ['--shard', '3/3'])
    for (const wrong of ['0/3', '4/3', 'x', '1', '1/0', '1/3x', '-1/3', '1.5/3', '']) {
        assert.throws(() => shardArgs(wrong, 'unit-tests'), /--shard is <n>\/<total>/, wrong)
    }
    for (const job of [undefined, 'check-run']) {
        assert.throws(() => shardArgs('1/3', job), /only for the CI job of Vitest/)
    }
})

test('a run of a shard names its files and shows its output, and one that did not divide them fails', () => {
    const line = 'shard 1/3: 2 of 5 test files'
    const stdout = `RUN\n${line}\nTests 9 passed`
    const passed = { status: 'ok', output: undefined, stdout }
    assert.deepEqual(shardOutcome(passed), { ...passed, reason: line, output: stdout })
    const warned = { ...passed, output: `${stdout}\na warning` }
    assert.deepEqual(shardOutcome(warned), { ...warned, reason: line })
    assert.equal(shardOutcome({ status: 'ok', stdout: 'Tests 9 passed' }).status, 'failed')
    const failed = { status: 'failed', output: line }
    assert.equal(shardOutcome(failed), failed)
})

test('`check` is refused while an e2e run holds the clone, and runs no step', async t => {
    const app = tempApp(t)
    const e2e = holdFixtures(app)
    const step = () => assert.fail('no step can run')
    await assert.rejects(runSteps(app, [['types', step]], quiet), /holds packages\//)
    e2e.release()
})

test('an e2e run and a build are refused at each step of `check`', async t => {
    const app = tempApp(t)
    let refused = 0
    const step = () => {
        assert.throws(() => holdFixtures(app), /holds packages\//)
        assert.throws(() => takeLock(app), /holds packages\//)
        refused += 1
        return { status: 'ok' }
    }
    const steps = ['first', 'second', 'third'].map(name => [name, step])
    assert.equal(await runSteps(app, steps, quiet), false)
    assert.equal(refused, 3)
    assert.ok(!existsSync(join(app, LOCK_FILE)))
})

test('a step that fails or throws fails the run, and the other steps still run', async t => {
    const app = tempApp(t)
    const lines = []
    const steps = [
        [
            'throws',
            () => {
                throw new Error('no types')
            },
        ],
        ['fails', () => ({ status: 'failed' })],
        ['passes', ok],
    ]
    assert.equal(await runSteps(app, steps, line => lines.push(line)), true)
    assert.deepEqual(lines, ['failed  throws', 'no types', 'failed  fails', 'ok      passes'])
})

test('removes the links of a run that was killed, before the first step', async t => {
    const app = tempApp(t)
    mkdirSync(join(app, 'tests/fixtures/packages/notestub'), { recursive: true })
    symlinkSync('../tests/fixtures/packages/notestub', join(app, 'packages/notestub'))
    const seen = []
    const step = () => {
        seen.push(...linkedFixtures(app))
        return { status: 'ok' }
    }
    await runSteps(app, [['types', step]], quiet)
    assert.deepEqual(seen, [])
})

const recorded = results => {
    const ran = []
    const step = name => () => {
        ran.push(name)
        return results[name] ?? { status: 'ok' }
    }
    const steps = { types: step('types'), migrate: step('migrate'), compile: step('compile') }
    return { ran, steps }
}

test('with the fixtures linked, `check` writes the types, checks the migrations and compiles', () => {
    const { ran, steps } = recorded({})
    assert.deepEqual(typesWithLinks(steps), { status: 'ok', output: undefined })
    assert.deepEqual(ran, ['types', 'migrate', 'compile'])
})

test('types that fail stop the fixture step, and a migration that fails fails it', () => {
    const stale = recorded({ types: { status: 'failed', output: 'commit them' } })
    assert.deepEqual(typesWithLinks(stale.steps), { status: 'failed', output: 'commit them' })
    assert.deepEqual(stale.ran, ['types'])

    const migration = recorded({ migrate: { status: 'failed', output: 'bad migration' } })
    assert.deepEqual(typesWithLinks(migration.steps), {
        status: 'failed',
        output: 'bad migration',
    })
    assert.deepEqual(migration.ran, ['types', 'migrate', 'compile'])
})

test('a step that needs the types also runs when they failed, and shows both outputs', () => {
    const step = { status: 'ok', output: 'a warning', reason: 'shard 1/4' }
    const stale = { status: 'failed', output: 'commit them' }
    assert.deepEqual(
        withTypes(
            () => stale,
            () => step
        ),
        { status: 'failed', output: 'commit them\na warning' }
    )
    assert.equal(
        withTypes(ok, () => step),
        step
    )
})

test('`check` is refused at its start while a dev server runs, and runs no step', async t => {
    const app = tempApp(t)
    mkdirSync(join(app, '.ferrobase'))
    writeFileSync(join(app, DEV_PID_FILE), `${process.pid}\n`)
    const step = () => assert.fail('no step can run')
    await assert.rejects(runSteps(app, [['types', step]], quiet), {
        message: /a dev server runs.*Stop the dev server, or run this in another lane\./,
    })
    assert.ok(!existsSync(join(app, LOCK_FILE)))
})

/** An empty app with a copy of the scripts, for a run of the real `check.mjs`. */
function appWithScripts(t) {
    const app = tempApp(t)
    const own = join(import.meta.dirname, '..')
    cpSync(join(own, 'scripts'), join(app, 'scripts'), { recursive: true })
    cpSync(join(own, 'ferrobase-version.json'), join(app, 'ferrobase-version.json'))
    for (const [from, to] of [
        ['node_modules', join(app, 'node_modules')],
        ['../ferrobase', join(app, '../ferrobase')],
    ]) {
        symlinkSync(join(own, from), to)
    }
    return app
}

const checkIn = (app, ...args) =>
    spawnSync(process.execPath, ['scripts/check.mjs', ...args], { cwd: app, encoding: 'utf8' })

// In a new clone, no step ran before it. The app is empty, so the proof itself cannot pass
test('the job of the configs and the specs writes the projects of the fixture packages itself', t => {
    const app = appWithScripts(t)
    const fixture = join(app, 'tests/fixtures/packages/fruit')
    mkdirSync(fixture, { recursive: true })
    writeFileSync(join(fixture, 'tsconfig.json'), '{ "extends": "./tsconfig.ferrobase.json" }')
    const { stdout, stderr } = checkIn(app, '--ci-job', 'import-proof-testing')
    assert.match(stdout, /^failed {2}imports of configs and specs$/m, stderr)
    assert.ok(existsSync(join(fixture, 'tsconfig.ferrobase.json')), stdout)
})

// `--package` asks for a package that is in packages/
test('`check --package` is refused too while a dev server runs', t => {
    const app = appWithScripts(t)
    mkdirSync(join(app, 'packages/fruit'))
    writeFileSync(join(app, 'packages/fruit/manifest.ts'), '')
    mkdirSync(join(app, '.ferrobase'))
    writeFileSync(join(app, DEV_PID_FILE), `${process.pid}\n`)

    const run = checkIn(app, '--package', 'fruit')
    assert.match(run.stderr, /a dev server runs/)
    assert.equal(run.stdout, '')
    assert.equal(run.status, 1)
})

// The ways in which a test can read each package: a glob below `packages`, and the directory itself, as the last part of
// a path or as the directory of `readdirSync`. A path with one package after `packages` reads only that one.
const READS_PACKAGES = [
    /['"`/]packages\/\*/,
    /['"`/]packages\/?['"`]\s*\)/,
    /(readdirSync|readdir|opendirSync)\(\s*['"`]packages\/?['"`]/,
    /['"`]packages['"`]\s*,\s*['"`]\*/,
]
const readsPackages = source => READS_PACKAGES.some(form => form.test(source))

test('a test that reads each package is found in each of its forms', () => {
    for (const source of [
        "globSync('packages/*/server/index.ts', { cwd: root })",
        "globSync('packages/**/manifest.ts')",
        `globSync(\`\${root}/packages/*/schema.ts\`)`,
        "readdirSync(join(root, 'packages'))",
        "readdirSync('packages', { withFileTypes: true })",
        "const directory = resolve(app, 'packages')",
        `readdirSync(\`\${root}/packages\`)`,
        "globSync(join(root, 'packages', '*', 'manifest.ts'))",
    ]) {
        assert.ok(readsPackages(source), source)
    }
    for (const source of [
        "join(app.dir, 'packages', name)",
        "join(app.dir, 'packages/core/seed.ts')",
        "globSync('packages/core/**/*.ts')",
        "resolve(import.meta.dirname, '../../..')",
    ]) {
        assert.ok(!readsPackages(source), source)
    }
})

test('`check --package` also runs each test of core that reads all packages', () => {
    assert.deepEqual(testFilters(undefined), [])
    assert.deepEqual(testFilters('fruit'), ['packages/fruit/', ...APP_WIDE_TESTS])

    // A new test of core that reads each package must be in the list, or the CI of a feature does not run it
    const root = join(import.meta.dirname, '..')
    const reading = globSync('packages/core/**/*.test.{ts,tsx}', { cwd: root })
        .filter(file => readsPackages(readFileSync(join(root, file), 'utf8')))
        .sort()
    assert.deepEqual(reading, [...APP_WIDE_TESTS].sort())
})

test('a signal ends `check` after the step that runs, and it lets go of the clone', async t => {
    const app = tempApp(t)
    const source = `import { runSteps } from ${JSON.stringify(import.meta.resolve('./check-run.mjs'))}
// The step ends when the signal is there, however late it comes
const slow = () =>
    new Promise(done => {
        const alive = setInterval(() => {}, 1000)
        process.once('SIGTERM', () => {
            clearInterval(alive)
            done({ status: 'ok' })
        })
        console.log('in step')
    })
const next = () => {
    console.log('next step')
    return { status: 'ok' }
}
await runSteps(${JSON.stringify(app)}, [['slow', slow], ['next', next]])`
    const child = spawn(process.execPath, ['--input-type=module', '--eval', source], {
        stdio: ['ignore', 'pipe', 'inherit'],
    })
    const seen = []
    const lines = createInterface({ input: child.stdout })
    lines.on('line', line => {
        seen.push(line)
        if (line === 'in step') child.kill('SIGTERM')
    })
    const signal = await new Promise(done => child.once('close', (_code, end) => done(end)))
    assert.equal(signal, 'SIGTERM')
    assert.ok(!seen.includes('next step'), seen.join('\n'))
    assert.ok(!existsSync(join(app, LOCK_FILE)))
})
