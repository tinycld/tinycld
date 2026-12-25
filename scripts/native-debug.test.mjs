import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { LOCK_FILE, takeLock } from './clone-lock.mjs'
import {
    blockersOf,
    buildAndStart,
    deviceOf,
    errorLines,
    main,
    parseArguments,
} from './native-debug.mjs'
import { tempApp } from './temp-app.mjs'

test('a native build is refused while another run holds the clone, before it looks for a device', async t => {
    const app = tempApp(t)
    const release = takeLock(app)
    await assert.rejects(main(['ios'], app), /holds packages\//)
    release()
})

// The app of the test has no Ferrobase beside it, so it stops at the check of the pin
test('a native build that cannot start lets go of the clone', async t => {
    const app = tempApp(t)
    await assert.rejects(main(['ios'], app))
    assert.ok(!existsSync(join(app, LOCK_FILE)))
})

const JDK_17 = 'IMPLEMENTOR="Azul"\nJAVA_VERSION="17.0.15"\n'

// Records each step as one line, and fails at the step that starts with `failAt`
function recorder({ failAt, fingerprints = ['aaaa'] } = {}) {
    const steps = []
    const step = line => {
        steps.push(line)
        if (failAt !== undefined && line.startsWith(failAt)) throw new Error(`failed: ${failAt}`)
    }
    const values = [...fingerprints]
    return {
        steps,
        runners: {
            run: (command, args, { cwd, env } = {}) => {
                const where = cwd ? ` (in ${cwd})` : ''
                const variables = Object.entries(env ?? {}).map(
                    ([key, value]) => `${key}=${value} `
                )
                step(`${variables.join('')}${command} ${args.join(' ')}${where}`)
            },
            capture: (command, args) => {
                step(`${command} ${args.join(' ')}`)
                return `${values.length > 1 ? values.shift() : values[0]}\n`
            },
            remove: path => step(`remove ${path}`),
            copy: (from, to) => step(`copy ${from} ${to}`),
        },
    }
}

const fingerprint = platform =>
    `../ferrobase/ferrobase fingerprint --app . --platform ${platform} --configuration debug`

test('parseArguments takes one known platform and an optional device', () => {
    assert.deepEqual(parseArguments(['ios']), { platform: 'ios' })
    assert.deepEqual(parseArguments(['android', '--device', 'emulator-5556']), {
        platform: 'android',
        device: 'emulator-5556',
    })
    const wrong = [
        [],
        ['web'],
        ['ios', 'android'],
        ['ios', '--device'],
        ['ios', '--device', ''],
        ['ios', '--device', '--other'],
        ['ios', '--device', 'A', 'B'],
        ['ios', '--other', 'A'],
    ]
    for (const args of wrong) {
        assert.throws(() => parseArguments(args), /Usage: node scripts\/native-debug.mjs/)
    }
})

test('with --device, only the install and start commands get the id, on a machine with two devices', () => {
    const simulators = JSON.stringify({ devices: { 'iOS-26-5': [{ udid: 'A' }, { udid: 'B' }] } })
    const listings = { ios: simulators, android: 'X1\tdevice\nB\tdevice\n' }
    const expected = {
        ios: [
            'xcrun simctl install B ios/build/dd/Build/Products/Debug-iphonesimulator/TinyCld.app',
            'xcrun simctl launch --terminate-running-process B org.tinycld.app',
        ],
        android: [
            '/sdk/platform-tools/adb -s B install -r android/app/build/outputs/apk/debug/app-debug.apk',
            '/sdk/platform-tools/adb -s B shell am start -S -W -n org.tinycld.app/.MainActivity',
        ],
    }
    for (const name of ['ios', 'android']) {
        const { platform, device: wanted } = parseArguments([name, '--device', 'B'])
        const device = deviceOf(platform, listings[name], wanted)
        const { steps, runners } = recorder()
        buildAndStart({ platform, device, env: { ANDROID_HOME: '/sdk' }, ...runners })
        assert.deepEqual(
            steps.filter(step => step.split(' ').includes('B')),
            expected[name]
        )
    }
})

test('deviceOf refuses a wanted device that does not run', () => {
    assert.throws(
        () => deviceOf('android', 'X1\tdevice\nX2\toffline\n', 'X2'),
        /The device X2 does not run\. Found: X1\./
    )
})

test('the iOS steps run in order, and the app starts after the clean install', () => {
    const { steps, runners } = recorder()
    buildAndStart({ platform: 'ios', device: 'SIM-1', env: {}, ...runners })
    assert.deepEqual(steps, [
        '../ferrobase/ferrobase ota patch --app . --check',
        fingerprint('ios'),
        'TINYCLD_APS_ENVIRONMENT=development TINYCLD_RUNTIME_VERSION=aaaa pnpm exec one prebuild --platform ios',
        'git --no-pager diff --exit-code -- ios/one-link-set.json',
        'remove ios/build/dd',
        'SKIP_BUNDLING=1 xcodebuild -workspace TinyCld.xcworkspace -scheme TinyCld -configuration Debug -sdk iphonesimulator -destination generic/platform=iOS Simulator -derivedDataPath build/dd build (in ios)',
        'remove node_modules',
        'pnpm install --frozen-lockfile',
        fingerprint('ios'),
        'xcrun simctl install SIM-1 ios/build/dd/Build/Products/Debug-iphonesimulator/TinyCld.app',
        'xcrun simctl launch --terminate-running-process SIM-1 org.tinycld.app',
    ])
})

test('the Android steps run in order, with the debug network files in the project', () => {
    const { steps, runners } = recorder()
    const env = { ANDROID_HOME: '/sdk' }
    buildAndStart({ platform: 'android', device: 'emulator-1', env, ...runners })
    assert.deepEqual(steps, [
        '../ferrobase/ferrobase ota patch --app . --check',
        fingerprint('android'),
        'TINYCLD_APS_ENVIRONMENT=development TINYCLD_RUNTIME_VERSION=aaaa pnpm exec one prebuild --platform android',
        'copy native/android-debug android/app/src/debug',
        'remove android/.gradle',
        'find ./android ./node_modules -type d ( -name build -path */android/* -o -name .cxx ) -prune -exec rm -rf {} +',
        './gradlew --no-daemon generateCodegenArtifactsFromSchema (in android)',
        './gradlew --no-daemon -PreactNativeArchitectures=arm64-v8a assembleDebug (in android)',
        'remove node_modules',
        'pnpm install --frozen-lockfile',
        fingerprint('android'),
        '/sdk/platform-tools/adb -s emulator-1 install -r android/app/build/outputs/apk/debug/app-debug.apk',
        '/sdk/platform-tools/adb -s emulator-1 shell am start -S -W -n org.tinycld.app/.MainActivity',
    ])
})

test('a failed native build still ends with a clean install, and starts nothing', () => {
    const { steps, runners } = recorder({ failAt: 'SKIP_BUNDLING' })
    assert.throws(
        () => buildAndStart({ platform: 'ios', env: {}, ...runners }),
        /failed: SKIP_BUNDLING/
    )
    assert.deepEqual(steps.slice(-2), ['remove node_modules', 'pnpm install --frozen-lockfile'])
})

test('another link set stops the iOS build, and node_modules is installed again', () => {
    const { steps, runners } = recorder({ failAt: 'git' })
    assert.throws(() => buildAndStart({ platform: 'ios', env: {}, ...runners }), /failed: git/)
    assert.ok(!steps.some(step => step.includes('xcodebuild')))
    assert.equal(steps.at(-1), 'pnpm install --frozen-lockfile')
})

test('a failed clean install gives the build error first, and the command to repair', () => {
    const { runners } = recorder()
    const run = (command, args) => {
        if (command === 'xcodebuild') throw new Error('the build error')
        if (args[0] === 'install') throw new Error('the install error')
    }
    assert.throws(() => buildAndStart({ platform: 'ios', env: {}, ...runners, run }), {
        message:
            'the build error\nthe install error\nnode_modules is not complete. Run: rm -rf node_modules && pnpm install --frozen-lockfile',
    })
})

test('deviceOf takes the one booted simulator', () => {
    const listing = (...udids) =>
        JSON.stringify({ devices: { 'iOS-26-5': udids.map(udid => ({ udid })), 'iOS-18-0': [] } })
    assert.equal(deviceOf('ios', listing('A')), 'A')
    assert.throws(() => deviceOf('ios', listing()), /exactly one simulator, .*Found: none/)
    assert.throws(() => deviceOf('ios', listing('A', 'B')), /Found: A, B/)
})

test('deviceOf takes the one Android device that is ready', () => {
    const listing = (...lines) => ['List of devices attached', ...lines, '', ''].join('\n')
    assert.equal(
        deviceOf('android', listing('emulator-5554\tdevice', 'X1\toffline')),
        'emulator-5554'
    )
    assert.throws(() => deviceOf('android', listing('X1\tunauthorized')), /Found: none/)
    assert.throws(() => deviceOf('android', listing('X1\tdevice', 'X2\tdevice')), /Found: X1, X2/)
})

test('a missing launcher patch stops before anything changes', () => {
    const { steps, runners } = recorder({ failAt: '../ferrobase/ferrobase ota patch' })
    assert.throws(() => buildAndStart({ platform: 'ios', env: {}, ...runners }))
    assert.equal(steps.length, 1)
})

test('a fingerprint that changed during the build stops before the install', () => {
    const { steps, runners } = recorder({ fingerprints: ['aaaa', 'bbbb'] })
    assert.throws(
        () => buildAndStart({ platform: 'ios', env: {}, ...runners }),
        /from aaaa to bbbb/
    )
    assert.ok(!steps.some(step => step.startsWith('xcrun')))
})

test('blockersOf passes a machine that has everything', () => {
    const lockfile = { status: 0 }
    const machine = { env: { ANDROID_HOME: '/sdk' }, javaRelease: JDK_17, freeGb: 18, lockfile }
    assert.deepEqual(blockersOf({ platform: 'android', ...machine }), [])
    assert.deepEqual(blockersOf({ platform: 'ios', ...machine, env: {}, javaRelease: '' }), [])
})

test('blockersOf names each thing that is missing', () => {
    const blockers = blockersOf({
        platform: 'android',
        env: {},
        javaRelease: 'JAVA_VERSION="21.0.1"\n',
        freeGb: 17,
        lockfile: { status: 1, stdout: '', stderr: 'ERR_PNPM_OUTDATED_LOCKFILE' },
    })
    const text = blockers.join('\n')
    assert.equal(blockers.length, 4)
    const parts = ['18 GB', 'Run `pnpm install`', 'ERR_PNPM_', 'ANDROID_HOME', 'JDK 17']
    for (const part of parts) {
        assert.ok(text.includes(part), part)
    }
})

test('blockersOf refuses a build that would hold a fixture package', () => {
    const fixtures = 'packages/notestub is a link to a fixture package.'
    const blockers = blockersOf({
        platform: 'ios',
        env: {},
        javaRelease: '',
        freeGb: 18,
        lockfile: { status: 0 },
        fixtures,
    })
    assert.deepEqual(blockers, [fixtures])
})

test('errorLines gives each error of a log one time', t => {
    const dir = mkdtempSync(join(tmpdir(), 'tinycld-native-debug-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const file = join(dir, 'build.log')
    writeFileSync(file, 'ok\na.m:1: error: no\na.m:1: error: no\n** BUILD FAILED **\n')
    assert.equal(errorLines(file), 'a.m:1: error: no\n** BUILD FAILED **')
})
