// What the processes of the browser and the machine do now, for the record of a frozen page. No part of it needs root,
// and none waits for the browser: it can be what hangs. A fact that the system does not give is only absent.
import { execFile } from 'node:child_process'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { availableParallelism, freemem, loadavg, tmpdir, totalmem } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const COMMAND_MS = 20_000
const THREADS_MS = 500
const MB = 1024 * 1024
const NS_PER_MS = 1e6

const run = promisify(execFile)
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** The output of a command, also of one that failed or is not there: the reason is then the text. */
const outputOf = (command: string, args: string[]) =>
    run(command, args, { timeout: COMMAND_MS, maxBuffer: 64 * MB }).then(
        ({ stdout }) => stdout,
        (error: Error) => `${command}: ${error.message}\n`
    )

const textOf = (path: string) =>
    readFile(path, 'utf8').then(
        text => text.trim(),
        () => ''
    )

export interface BrowserProcess {
    id: number
    /** `browser`, or the type that Chromium gives a child, such as `renderer`. */
    type: string
}

/** The processes of the browsers that `parent` started, from the output of `ps -Ao pid=,ppid=,args=`. */
export function browserProcessesIn(processes: string, parent: number): BrowserProcess[] {
    const all = processes.split('\n').flatMap(line => {
        const [, id, parentId, command] = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line) ?? []
        return command === undefined
            ? []
            : [{ id: Number(id), parentId: Number(parentId), command }]
    })
    const childrenOf = (id: number): typeof all =>
        all
            .filter(({ parentId }) => parentId === id)
            .flatMap(child => [child, ...childrenOf(child.id)])
    return childrenOf(parent).flatMap(({ id, command }) => {
        const type = /\s--type=([\w-]+)/.exec(command)?.[1]
        if (type !== undefined) return [{ id, type }]
        return command.includes('--remote-debugging-') ? [{ id, type: 'browser' }] : []
    })
}

export const browserProcesses = async () =>
    browserProcessesIn(await outputOf('ps', ['-Ao', 'pid=,ppid=,args=']), process.pid)

interface ThreadTimes {
    name: string
    state: string
    wchan: string
    /** In nanoseconds: on a CPU, and ready to run but without a CPU. */
    ran: number
    waited: number
}

async function linuxThreads(directory: string): Promise<Map<string, ThreadTimes>> {
    const ids = await readdir(directory).catch(() => [])
    const threads = await Promise.all(
        ids.map(async id => {
            const [stat, wchan, times] = await Promise.all(
                ['stat', 'wchan', 'schedstat'].map(name => textOf(`${directory}/${id}/${name}`))
            )
            // The name is in parentheses and can have spaces and parentheses of its own
            const [, name = '?', state = '?'] = /^\d+ \((.*)\) (\S)/s.exec(stat) ?? []
            const [ran = 0, waited = 0] = times.split(' ').map(Number)
            return [id, { name, state, wchan, ran, waited }] as const
        })
    )
    // A thread that ended after the list was read has no state, and its times would be 0
    return new Map(threads.filter(([, { state }]) => state !== '?'))
}

/** One line for each thread. A long time "ready with no CPU" says that the machine gave the thread no time. */
export async function describeLinuxThreads(
    directory: string,
    wait: () => Promise<unknown> = () => pause(THREADS_MS)
) {
    const start = performance.now()
    const before = await linuxThreads(directory)
    await wait()
    const after = await linuxThreads(directory)
    const duringMs = Math.round(performance.now() - start)
    const ms = (now: number, start = 0) => Math.round((now - start) / NS_PER_MS)
    const lines = [...after].map(([id, thread]) => {
        const earlier = before.get(id)
        const ran = ms(thread.ran, earlier?.ran)
        const waited = ms(thread.waited, earlier?.waited)
        return `${id} ${thread.name}: state ${thread.state}, wchan ${thread.wchan || '?'}, ran ${ran} ms, ready with no CPU ${waited} ms`
    })
    return `The threads in ${duringMs} ms:\n${lines.join('\n')}\n`
}

/**
 * The native stacks of all threads on macOS, and the state of each thread on Linux, which gives no stack without root. On
 * macOS, `path` is the place for the output: with no place, `sample` leaves a file in /tmp.
 */
export async function threadsOf({ id }: BrowserProcess, path: string): Promise<string> {
    if (process.platform !== 'darwin') return describeLinuxThreads(`/proc/${id}/task`)
    const output = await outputOf('sample', [String(id), '1', '-file', path])
    const stacks = (await textOf(path)) || output
    // Measured on a busy machine: the look starts up to 3 s late, and the names take some seconds more
    return `The stacks are of 1 s in this time, and not always of its start. The names of the functions of Chromium are wrong: compare the depth and the offsets with those of an idle page.\n${stacks}\n`
}

/** A turn for the threads of one freeze, as the function that ends it, or why there is none. */
export type Turn =
    | { end: () => Promise<void>; refusal?: undefined }
    | { end?: undefined; refusal: string }

export type TakeTurn = () => Promise<Turn>

const errorCode = (error: unknown) =>
    error instanceof Error && 'code' in error ? error.code : undefined

function isRunning(id: number): boolean {
    try {
        process.kill(id, 0)
        return true
    } catch (error) {
        return errorCode(error) !== 'ESRCH'
    }
}

/** Makes the lock with the process that has it, or says why not. */
async function takeLock(lock: string): Promise<string | undefined> {
    try {
        await writeFile(lock, String(process.pid), { flag: 'wx' })
        return undefined
    } catch (error) {
        if (errorCode(error) !== 'EEXIST') return `the lock has no file (${error})`
    }
    // Empty when the owner did not write yet, or just ended
    const owner = Number(await textOf(lock))
    if (owner === 0) return 'another freeze has the turn'
    if (isRunning(owner)) {
        return `another freeze has the turn, in the worker with process ${owner}`
    }
    // Only one process can make this directory, so two workers do not both remove the lock of an owner that is gone. One
    // rare order stays: after the read above, the owner removes its lock and ends, and a third worker takes the lock
    // before the `rm` below. That costs two `sample` runs at one time.
    const isMine = await mkdir(`${lock}-of-${owner}`).then(
        () => true,
        () => false
    )
    if (!isMine) return `another worker takes the turn of process ${owner}, which is gone`
    await rm(lock, { force: true })
    return takeLock(lock)
}

/** One turn at a time for all who use the same lock, a file, and at most `limit` turns here. */
export function threadTurns(lock: string, limit: number): TakeTurn {
    let taken = 0
    return async () => {
        if (taken >= limit) return { refusal: `this worker already had its ${limit} turns` }
        const refusal = await takeLock(lock)
        if (refusal !== undefined) return { refusal }
        taken += 1
        return { end: () => rm(lock, { force: true }).catch(() => undefined) }
    }
}

const TURNS_OF_WORKER = 2

/**
 * `sample` takes much CPU, and pages often freeze when the machine has none left. So a run has one turn at a time. The
 * parent is the process of the run: the lock that a killed run leaves stops no other run. Linux only reads files.
 */
export const takeThreadTurn: TakeTurn =
    process.platform === 'darwin'
        ? threadTurns(join(tmpdir(), `frozen-page-threads-${process.ppid}`), TURNS_OF_WORKER)
        : async () => ({ end: async () => undefined })

const PRESSURES = ['cpu', 'memory', 'io']

async function memoryPressure(): Promise<string[]> {
    if (process.platform === 'darwin') {
        return [await outputOf('sysctl', ['vm.swapusage', 'kern.memorystatus_level'])]
    }
    const memory = (await textOf('/proc/meminfo')).split('\n')
    const pressures = await Promise.all(
        PRESSURES.map(
            async name => `pressure of ${name}: ${await textOf(`/proc/pressure/${name}`)}`
        )
    )
    return [
        ...memory.filter(line => /^(MemAvailable|SwapTotal|SwapFree):/.test(line)),
        ...pressures,
    ]
}

export async function describeMachine(processes: BrowserProcess[]): Promise<string> {
    const ids = processes.map(({ id }) => id).join(',')
    const [pressure, states] = await Promise.all([
        memoryPressure(),
        ids === ''
            ? 'No process of the browser was found.'
            : outputOf('ps', ['-o', 'pid,stat,pri,time,rss', '-p', ids]),
    ])
    const load = loadavg().map(value => value.toFixed(1))
    return [
        `Load of the machine: ${load.join(' ')}, with ${availableParallelism()} CPUs`,
        `Free memory: ${Math.round(freemem() / MB)} of ${Math.round(totalmem() / MB)} MB`,
        ...pressure.map(text => text.trim()),
        states.trim(),
    ].join('\n')
}
