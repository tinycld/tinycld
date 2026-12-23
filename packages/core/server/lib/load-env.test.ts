import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadEnv } from '@tinycld/core/server/lib/load-env'
import { expect, onTestFinished, test } from 'vitest'

test('the shell wins over a file, and a near file wins over one above it', () => {
    const root = mkdtempSync(join(tmpdir(), 'tinycld-load-env-'))
    const before = { ...process.env }
    onTestFinished(() => {
        process.env = before
        rmSync(root, { recursive: true, force: true })
    })
    const near = join(root, 'a/b')
    mkdirSync(near, { recursive: true })
    writeFileSync(join(near, '.env'), 'LOAD_ENV_SHELL=near\nLOAD_ENV_BOTH=near\n')
    writeFileSync(join(root, '.env'), 'LOAD_ENV_BOTH=far\nLOAD_ENV_FAR=far\n')
    process.env.LOAD_ENV_SHELL = 'shell'

    expect(loadEnv({ cwd: near, maxLevels: 1 })).toEqual([join(near, '.env')])
    expect(process.env.LOAD_ENV_FAR).toBeUndefined()
    expect(loadEnv({ cwd: near, maxLevels: 2 })).toEqual([join(near, '.env'), join(root, '.env')])
    expect(process.env.LOAD_ENV_SHELL).toBe('shell')
    expect(process.env.LOAD_ENV_BOTH).toBe('near')
    expect(process.env.LOAD_ENV_FAR).toBe('far')
})
