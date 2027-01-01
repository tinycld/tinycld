import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startServer } from '@ferrobase/client/testing'
import { afterAll, expect, test } from 'vitest'
import { startWithReport } from '../../../../tests/start-report'
import { untilPasses } from '../../../../tests/until-passes'

const directory = mkdtempSync(join(tmpdir(), 'tinycld-start-'))
afterAll(() => rmSync(directory, { recursive: true, force: true }))

// What a log must not keep: all of it is invented
const OUTPUT = [
    '2027-01-01T10:00:00.000000Z  WARN ferrobase_auth::mail: mail is captured, not sent file="/tmp/mail.jsonl"',
    '2027-01-01T10:00:00.100000Z  INFO ferrobase::server: the link is /a/setup#token=aaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    '2027-01-01T10:00:00.200000Z  WARN widgets: Dear person@example.test, the secret words of a mail',
    'a line of a mail text',
    'error: Dear Anna, the words of a mail to bob@corp',
    "thread 'main' panicked at src/start.rs:12:5:",
    'Dear Anna, the words of a mail to bob@corp',
    'error: Dear Anna, the words of a mail',
    '2027-01-01T10:00:00.300000Z ERROR ferrobase::mail: Dear Anna, a mail to bob@corp code=mail_refused',
    "thread 'Dear Anna' panicked at Dear Anna, the words of a mail",
]

/** A binary that writes the lines of `OUTPUT`, and then does `end`. */
function fakeServer(name: string, end: string) {
    const file = join(directory, name)
    const write = OUTPUT.map(line => `console.error(${JSON.stringify(line)})`).join('\n')
    writeFileSync(
        file,
        `#!${process.execPath}\nconsole.log('{"event":"other","controlToken":"stdout-secret"}')\n${write}\n${end}\n`
    )
    chmodSync(file, 0o755)
    return file
}

const failureOf = (binary: string, limitMs: number) =>
    startWithReport(() => startServer({ app: directory, binary }), {
        limitMs,
        steps: { build: 12 },
    }).then(
        () => 'started',
        (error: Error) => error.message
    )

function expectCleanReport(report: string) {
    expect(report).toContain('build took 12 ms')
    expect(report).toMatch(/spawn at \+\d+ ms/)
    expect(report).toMatch(/\+\d+ ms {2}WARN ferrobase_auth::mail\n/)
    expect(report).toContain('WARN widgets\n')
    expect(report).toContain('ERROR ferrobase::mail code=mail_refused')
    expect(report).toContain('error: (text left out)')
    expect(report).toContain('panic at src/start.rs:12:5')
    const secrets = ['aaaaaaaaaa', 'stdout-secret', 'person@', 'bob@', 'Dear', 'words', 'mail text']
    for (const secret of secrets) expect(report).not.toContain(secret)
}

test('a server that does not get ready gives its output and its steps, and stops', async () => {
    const pidFile = join(directory, 'pid')
    const binary = fakeServer(
        'hangs',
        // A server that does not end at SIGTERM
        `process.on('SIGTERM', () => {})\nrequire('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid))\nsetInterval(() => {}, 1000)`
    )
    const report = await failureOf(binary, 3000)
    expect(report).toContain('the test server was not ready after 3000 ms')
    expect(report).toContain('ready line: none')
    expectCleanReport(report)
    const pid = Number(readFileSync(pidFile, 'utf8'))
    await untilPasses(() => expect(() => process.kill(pid, 0)).toThrow())
})

// A test reads the reason of a failed start from this error, such as a setting that the server refuses
test('a server that ends before it is ready keeps the error of `startServer`', async () => {
    const binary = fakeServer('ends', 'process.exitCode = 3')
    const start = () => startServer({ app: directory, binary })
    const errorOf = (started: Promise<unknown>) =>
        started.then(
            () => new Error('started'),
            (error: Error) => error
        )
    const plain = await errorOf(start())
    const error = await errorOf(startWithReport(start, { limitMs: 20_000 }))
    expect(plain.message).toContain('before it was ready (code 3')
    expect(error.message).toBe(plain.message)
    expect(error.constructor).toBe(plain.constructor)
})
