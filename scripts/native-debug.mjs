// Builds the native debug binary of the app, installs it on the one running simulator or Android device,
// and starts it.
//   node scripts/native-debug.mjs <ios|android> [--device <id>]
// With two or more running devices, give the id: a simulator UDID, or a serial of `adb devices`.
// The binary holds no JavaScript: it loads the bundle from `ferrobase dev --port 8081 --native <ios|android>`.
// Stop `ferrobase dev` during this build, and start it after: it reads each native file that the build writes, and
// gives no answer for many minutes, so the app finds no bundle (G40).
// iOS needs Xcode and CocoaPods. Android needs JAVA_HOME (a JDK 17) and ANDROID_HOME.
import './node-version.mjs'
import { spawnSync } from 'node:child_process'
import {
    closeSync,
    cpSync,
    existsSync,
    mkdirSync,
    openSync,
    readFileSync,
    rmSync,
    statfsSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withLock } from './clone-lock.mjs'
import { linksProblem } from './fixture-links.mjs'
import { pinProblem } from './get-ferrobase.mjs'
import { checkLockfile } from './lockfile.mjs'
import { outDirsOf } from './out-dirs.mjs'

const APP_ID = 'org.tinycld.app'
const PLATFORMS = ['ios', 'android']
const NEED_GB = 18
const FERROBASE = '../ferrobase/ferrobase'
const IOS_APP = 'ios/build/dd/Build/Products/Debug-iphonesimulator/TinyCld.app'
const ANDROID_APK = 'android/app/build/outputs/apk/debug/app-debug.apk'
const LINK_SET = 'ios/one-link-set.json'
const REPAIR = 'rm -rf node_modules && pnpm install --frozen-lockfile'
const USAGE = 'Usage: node scripts/native-debug.mjs <ios|android> [--device <id>]'

export function parseArguments([platform, ...options]) {
    if (!PLATFORMS.includes(platform)) throw new Error(USAGE)
    if (options.length === 0) return { platform }
    const [flag, device, ...others] = options
    if (flag !== '--device' || !device || device.startsWith('-') || others.length > 0) {
        throw new Error(USAGE)
    }
    return { platform, device }
}

// The reasons to stop before a build that takes many minutes
export function blockersOf({ platform, env, javaRelease, freeGb, lockfile, fixtures }) {
    // `one prebuild` links the native modules of each package in packages/
    const blockers = fixtures ? [fixtures] : []
    if (freeGb < NEED_GB) {
        blockers.push(`A native build needs ${NEED_GB} GB of free disk, and ${freeGb} GB are free.`)
    }
    // The clean install at the end is frozen. In a lane with a feature, pnpm-lock.yaml holds more than
    // pnpm-lock.core.yaml, so only pnpm can tell if it is current.
    if (lockfile.status !== 0) {
        const detail = [lockfile.stdout, lockfile.stderr, lockfile.error?.message]
            .filter(Boolean)
            .join('\n')
            .trim()
        blockers.push(
            `pnpm-lock.yaml is not current for the manifests. Run \`pnpm install\`.\n${detail}`
        )
    }
    if (platform === 'android') {
        if (!env.ANDROID_HOME) blockers.push('Set ANDROID_HOME to the Android SDK.')
        if (!/^JAVA_VERSION="17[."]/m.test(javaRelease)) {
            blockers.push('Set JAVA_HOME to a JDK 17.')
        }
    }
    return blockers
}

// The one device that gets the app. `listing` is the output of `simctl list devices booted --json` or `adb devices`.
// `wanted` must be in it: a wrong id would fail only after a build of many minutes.
export function deviceOf(platform, listing, wanted) {
    const devices =
        platform === 'ios'
            ? Object.values(JSON.parse(listing).devices).flatMap(list => list.map(d => d.udid))
            : [...listing.matchAll(/^(\S+)\tdevice$/gm)].map(match => match[1])
    const found = devices.length === 0 ? 'none' : devices.join(', ')
    if (wanted !== undefined) {
        if (devices.includes(wanted)) return wanted
        throw new Error(`The device ${wanted} does not run. Found: ${found}.`)
    }
    if (devices.length !== 1) {
        const need =
            platform === 'ios'
                ? 'Boot exactly one simulator, or give --device <id>.'
                : 'Attach exactly one device or emulator, or give --device <id>.'
        throw new Error(`${need} Found: ${found}.`)
    }
    return devices[0]
}

export function buildAndStart({ platform, device, env, run, capture, remove, copy }) {
    const fingerprint = () =>
        capture(FERROBASE, [
            'fingerprint',
            '--app',
            '.',
            '--platform',
            platform,
            '--configuration',
            'debug',
        ]).trim()

    run(FERROBASE, ['ota', 'patch', '--app', '.', '--check'])
    const version = fingerprint()
    let buildError
    try {
        run('pnpm', ['exec', 'one', 'prebuild', '--platform', platform], {
            env: { TINYCLD_APS_ENVIRONMENT: 'development', TINYCLD_RUNTIME_VERSION: version },
        })
        if (platform === 'ios') buildIos({ run, remove })
        else buildAndroid({ run, remove, copy })
    } catch (error) {
        buildError = error
    }
    // `one prebuild` and Gradle write into node_modules, and pnpm does not see that: only a new install is clean
    try {
        remove('node_modules')
        run('pnpm', ['install', '--frozen-lockfile'])
    } catch (error) {
        // The build error is first: it is the cause that the reader must correct
        const messages = buildError ? [buildError.message, error.message] : [error.message]
        throw new Error([...messages, `node_modules is not complete. Run: ${REPAIR}`].join('\n'))
    }
    if (buildError) throw buildError
    const after = fingerprint()
    if (after !== version) {
        throw new Error(`The fingerprint changed during the build, from ${version} to ${after}.`)
    }

    // Last, because the app asks the dev server for a bundle at its start, and the bundle needs node_modules
    if (platform === 'ios') {
        run('xcrun', ['simctl', 'install', device, IOS_APP])
        run('xcrun', ['simctl', 'launch', '--terminate-running-process', device, APP_ID])
    } else {
        const adb = (...args) => run(adbOf(env), ['-s', device, ...args])
        adb('install', '-r', ANDROID_APK)
        adb('shell', 'am', 'start', '-S', '-W', '-n', `${APP_ID}/.MainActivity`)
    }
}

function adbOf(env) {
    return join(env.ANDROID_HOME, 'platform-tools/adb')
}

function buildIos({ run, remove }) {
    // The fingerprint of the release binary reads the committed file, and `one prebuild` writes it again
    run('git', ['--no-pager', 'diff', '--exit-code', '--', LINK_SET], {
        hint: `. One wrote another ${LINK_SET} than the committed file. Commit the new file, then build again.`,
    })
    remove('ios/build/dd')
    const destination = 'generic/platform=iOS Simulator'
    run(
        'xcodebuild',
        [
            ...['-workspace', 'TinyCld.xcworkspace', '-scheme', 'TinyCld'],
            ...['-configuration', 'Debug', '-sdk', 'iphonesimulator'],
            ...['-destination', destination, '-derivedDataPath', 'build/dd', 'build'],
        ],
        // The dev server gives the bundle, so the build phase of React Native must not run Metro
        { cwd: 'ios', env: { SKIP_BUNDLING: '1' }, log: 'ios-xcodebuild.log' }
    )
}

function buildAndroid({ run, remove, copy }) {
    copy('native/android-debug', 'android/app/src/debug')
    // An old build output can hide a change of the project
    remove('android/.gradle')
    const outputs = ['-name', 'build', '-path', '*/android/*', '-o', '-name', '.cxx']
    run('find', [
        ...['./android', './node_modules', '-type', 'd', '(', ...outputs, ')'],
        ...['-prune', '-exec', 'rm', '-rf', '{}', '+'],
    ])
    const gradle = (...args) =>
        run('./gradlew', ['--no-daemon', ...args], { cwd: 'android', log: 'android-gradle.log' })
    gradle('generateCodegenArtifactsFromSchema')
    // One ABI: with all four, the APK can be too large for the disk of an emulator
    gradle('-PreactNativeArchitectures=arm64-v8a', 'assembleDebug')
}

function runnersFor(appDir) {
    const logDir = resolve(appDir, outDirsOf(appDir).nativeLogs)

    function spawn(command, args, { cwd = '.', env = {}, stdio }) {
        console.log(`== ${command} ${args.join(' ')}`)
        const result = spawnSync(command, args, {
            cwd: join(appDir, cwd),
            // CocoaPods stops without a UTF-8 locale
            env: { LANG: 'en_US.UTF-8', ...process.env, ...env },
            stdio,
            encoding: 'utf8',
        })
        if (result.error) throw result.error
        return result
    }

    function check(result, command, detail = '') {
        if (result.status === 0) return
        const end = result.signal ? `stopped by ${result.signal}` : `exit code ${result.status}`
        throw new Error(`${command}: ${end}${detail}`)
    }

    return {
        run(command, args, { cwd, env, log, hint } = {}) {
            if (log === undefined) {
                check(spawn(command, args, { cwd, env, stdio: 'inherit' }), command, hint)
                return
            }
            mkdirSync(logDir, { recursive: true })
            const file = join(logDir, log)
            const output = openSync(file, 'w')
            try {
                const result = spawn(command, args, {
                    cwd,
                    env,
                    stdio: ['ignore', output, output],
                })
                check(result, command, `. The log is ${file}\n${errorLines(file)}`)
            } finally {
                closeSync(output)
            }
        },
        capture(command, args) {
            const result = spawn(command, args, { stdio: ['ignore', 'pipe', 'inherit'] })
            check(result, command)
            return result.stdout
        },
        remove: path => rmSync(join(appDir, path), { recursive: true, force: true }),
        copy: (from, to) => cpSync(join(appDir, from), join(appDir, to), { recursive: true }),
    }
}

export function errorLines(file) {
    const lines = readFileSync(file, 'utf8')
        .split('\n')
        .filter(line => /error:|^e: |FAILURE|FAILED|What went wrong/.test(line))
    return [...new Set(lines)].slice(0, 40).join('\n')
}

function readIfPresent(file) {
    return existsSync(file) ? readFileSync(file, 'utf8') : ''
}

/** Holds the lock of the clone for the whole build: `one prebuild` and the build read packages/. */
export function main(args, appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')) {
    const { platform, device: wanted } = parseArguments(args)
    return withLock(appDir, () => build(appDir, platform, wanted))
}

function build(appDir, platform, wanted) {
    const problem = pinProblem(appDir)
    if (problem) throw new Error(problem)
    const env = process.env
    const disk = statfsSync(appDir)
    const blockers = blockersOf({
        platform,
        env,
        javaRelease: readIfPresent(join(env.JAVA_HOME ?? '', 'release')),
        freeGb: Math.floor((disk.bavail * disk.bsize) / 1024 ** 3),
        lockfile: checkLockfile(appDir),
        fixtures: linksProblem(appDir),
    })
    if (blockers.length > 0) throw new Error(blockers.join('\n'))

    const runners = runnersFor(appDir)
    const listing =
        platform === 'ios'
            ? runners.capture('xcrun', ['simctl', 'list', 'devices', 'booted', '--json'])
            : runners.capture(adbOf(env), ['devices'])
    const device = deviceOf(platform, listing, wanted)

    // A signal to the process group stops the command that runs. This process stays, so that it can install
    // node_modules again. A signal to this process only has no effect: the build runs to its end.
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => {})
    buildAndStart({ platform, device, env, ...runners })
}

if (import.meta.main) {
    try {
        await main(process.argv.slice(2))
    } catch (error) {
        console.error(error.message)
        process.exitCode = 1
    }
}
