// Builds the native debug binary of the app, installs it on the running simulator or emulator, and starts it.
//   node scripts/native-debug.mjs <ios|android>
// The binary holds no JavaScript: it loads the bundle from `ferrobase dev --port 8081 --native <ios|android>`.
// Stop `ferrobase dev` during this build, and start it after: it tries to compile the native files that the build
// writes, and the app then shows an error screen that cannot be closed (G40).
// iOS needs Xcode and CocoaPods. Android needs JAVA_HOME (a JDK 17) and ANDROID_HOME.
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

const APP_ID = 'org.tinycld.app'
const PLATFORMS = ['ios', 'android']
const NEED_GB = 18
const FERROBASE = '../ferrobase/ferrobase'
const IOS_APP = 'ios/build/dd/Build/Products/Debug-iphonesimulator/TinyCld.app'
const ANDROID_APK = 'android/app/build/outputs/apk/debug/app-debug.apk'
const USAGE = 'Usage: node scripts/native-debug.mjs <ios|android>'

export function parsePlatform(args) {
    if (args.length !== 1 || !PLATFORMS.includes(args[0])) throw new Error(USAGE)
    return args[0]
}

// The reasons to stop before a build that takes many minutes
export function blockersOf({ platform, env, javaRelease, freeGb, lockfiles }) {
    const blockers = []
    if (freeGb < NEED_GB) {
        blockers.push(`A native build needs ${NEED_GB} GB of free disk, and ${freeGb} GB are free.`)
    }
    // The clean install at the end reads pnpm-lock.yaml, which is local state
    if (lockfiles.local !== lockfiles.core) {
        blockers.push(
            'pnpm-lock.yaml is not equal to pnpm-lock.core.yaml. Use a clone with no feature in packages/, run `pnpm install`, and copy pnpm-lock.yaml to pnpm-lock.core.yaml when you changed a dependency.'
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

export function buildAndStart({ platform, env, run, capture, remove, copy }) {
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
    try {
        run('pnpm', ['exec', 'one', 'prebuild', '--platform', platform], {
            env: { TINYCLD_RUNTIME_VERSION: version },
        })
        if (platform === 'ios') buildIos({ run, remove })
        else buildAndroid({ run, remove, copy })
    } finally {
        // `one prebuild` and Gradle write into node_modules, and pnpm does not see that: only a new install is clean
        remove('node_modules')
        run('pnpm', ['install', '--frozen-lockfile'])
    }
    const after = fingerprint()
    if (after !== version) {
        throw new Error(`The fingerprint changed during the build, from ${version} to ${after}.`)
    }

    // Last, because the app asks the dev server for a bundle at its start, and the bundle needs node_modules
    if (platform === 'ios') {
        run('xcrun', ['simctl', 'install', 'booted', IOS_APP])
        run('xcrun', ['simctl', 'launch', '--terminate-running-process', 'booted', APP_ID])
    } else {
        const adb = join(env.ANDROID_HOME, 'platform-tools/adb')
        run(adb, ['install', '-r', ANDROID_APK])
        run(adb, ['shell', 'am', 'start', '-S', '-W', '-n', `${APP_ID}/.MainActivity`])
    }
}

function buildIos({ run, remove }) {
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
    remove('android/.gradle')
    const gradle = (...args) =>
        run('./gradlew', ['--no-daemon', ...args], { cwd: 'android', log: 'android-gradle.log' })
    gradle('generateCodegenArtifactsFromSchema')
    // One ABI: with all four, the APK can be too large for the disk of an emulator
    gradle('-PreactNativeArchitectures=arm64-v8a', 'assembleDebug')
}

function runnersFor(appDir) {
    const logDir = resolve(appDir, '../native-logs')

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
        run(command, args, { cwd, env, log } = {}) {
            if (log === undefined) {
                check(spawn(command, args, { cwd, env, stdio: 'inherit' }), command)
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

function main() {
    const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
    const platform = parsePlatform(process.argv.slice(2))
    const env = process.env
    const disk = statfsSync(appDir)
    const blockers = blockersOf({
        platform,
        env,
        javaRelease: readIfPresent(join(env.JAVA_HOME ?? '', 'release')),
        freeGb: Math.floor((disk.bavail * disk.bsize) / 1024 ** 3),
        lockfiles: {
            local: readIfPresent(join(appDir, 'pnpm-lock.yaml')),
            core: readIfPresent(join(appDir, 'pnpm-lock.core.yaml')),
        },
    })
    if (blockers.length > 0) throw new Error(blockers.join('\n'))

    // Ctrl-C stops the command that runs. This process stays, so that it can install node_modules again.
    process.on('SIGINT', () => {})
    buildAndStart({ platform, env, ...runnersFor(appDir) })
}

if (import.meta.main) {
    try {
        main()
    } catch (error) {
        console.error(error.message)
        process.exitCode = 1
    }
}
