import * as path from 'node:path'
import type { PlaywrightTestConfig } from '@playwright/test'

export const SPECS_ENV = 'TINYCLD_E2E_SPECS'

// What the CLI hands the combined config: a member and the real, absolute
// paths of its spec files to run.
export interface MemberSpecs {
    dir: string
    name: string
    files: string[]
}

export interface LoadedMember extends MemberSpecs {
    config: PlaywrightTestConfig
    realTestDir: string
}

type Project = NonNullable<PlaywrightTestConfig['projects']>[number]

function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// A project name prefix from the package name: `@tinycld/books` → `books`.
function slugOf(name: string): string {
    return name.split('/').pop() ?? name
}

type Matcher = NonNullable<Project['testMatch']>

// Playwright takes a glob string, a RegExp, or a list of them. A string becomes
// the equivalent RegExp (`**`, `*`, `?`); a glob with no directory part matches
// on the file name.
function globToRegExp(glob: string): RegExp {
    let source = ''
    for (let i = 0; i < glob.length; i++) {
        const char = glob[i]
        if (char === '*' && glob[i + 1] === '*') {
            source += '.*'
            i += glob[i + 2] === '/' ? 2 : 1
        } else if (char === '*') {
            source += '[^/]*'
        } else if (char === '?') {
            source += '[^/]'
        } else {
            source += escapeRegExp(char)
        }
    }
    return new RegExp(glob.includes('/') ? `${source}$` : `(^|/)${source}$`)
}

function matchesAny(matcher: Matcher, file: string): boolean {
    const patterns = Array.isArray(matcher) ? matcher : [matcher]
    const posix = file.split(path.sep).join('/')
    return patterns.some(pattern => {
        const regexp = typeof pattern === 'string' ? globToRegExp(pattern) : pattern
        regexp.lastIndex = 0
        return regexp.test(posix)
    })
}

const DEFAULT_TEST_MATCH = /\.(spec|test)\.[cm]?[jt]sx?$/

// Whether the project's own testMatch and testIgnore pick the file, on any of
// the paths Playwright may reach it by.
function projectSelects(project: Project, config: PlaywrightTestConfig, paths: string[]): boolean {
    const match = project.testMatch ?? config.testMatch ?? DEFAULT_TEST_MATCH
    const ignore = project.testIgnore ?? config.testIgnore
    const picked = paths.some(file => matchesAny(match, file))
    const ignored = ignore !== undefined && paths.some(file => matchesAny(ignore, file))
    return picked && !ignored
}

interface NamedFile {
    // A pattern on the path under the member's test dir. It matches whichever
    // route Playwright walked to the file (the real dir, or the node_modules
    // symlink a member config uses), and cannot select a file of the same name
    // in another member.
    matcher: RegExp
    paths: string[]
}

function namedFiles(member: LoadedMember): NamedFile[] {
    return member.files.map(file => {
        const relative = path.relative(member.realTestDir, file)
        if (relative.startsWith('..') || path.isAbsolute(relative)) {
            throw new Error(
                `${file} is not under the test dir of ${member.name} (${member.realTestDir})`
            )
        }
        const parts = relative.split(path.sep).map(escapeRegExp)
        const configDir = member.config.testDir ?? member.realTestDir
        return {
            matcher: new RegExp(`[\\\\/]${parts.join('[\\\\/]')}$`),
            paths: [file, path.join(configDir, relative)],
        }
    })
}

// The servers and the seed belong to the whole run, so every member must ask
// for the same ones. A member with its own stack cannot join a combined run.
function sharedStack(config: PlaywrightTestConfig): string {
    return JSON.stringify([config.webServer ?? null, config.globalSetup ?? null])
}

function memberProjects(member: LoadedMember): Project[] {
    const slug = slugOf(member.name)
    const { config } = member
    const named = namedFiles(member)
    const own = config.projects?.length ? config.projects : [{}]
    return own.map(project => {
        // A project keeps only the named files its own testMatch/testIgnore
        // would pick, so a file another project owns does not run twice or in
        // the wrong project. A project left with none keeps an empty match
        // (it stays, so projects that depend on it still resolve).
        const testMatch = named
            .filter(({ paths }) => projectSelects(project, config, paths))
            .map(({ matcher }) => matcher)
        return {
            ...project,
            name: project.name ? `${slug}:${project.name}` : slug,
            testDir: project.testDir ?? config.testDir,
            timeout: project.timeout ?? config.timeout,
            dependencies: project.dependencies?.map(dependency => `${slug}:${dependency}`),
            testMatch,
            testIgnore: undefined,
        }
    })
}

// One config for all the members: the run-level settings (servers, seed,
// reporter, workers, browser) come from the first member, which every member
// inherits them from, and each member becomes one project (or its own
// projects, prefixed) that keeps its test dir, timeout and filters.
export function combineMemberConfigs(members: LoadedMember[]): PlaywrightTestConfig {
    const [first, ...rest] = members
    if (!first) throw new Error('No spec files to run')
    const stack = sharedStack(first.config)
    for (const member of rest) {
        if (sharedStack(member.config) !== stack) {
            throw new Error(
                `${member.name} starts its own servers or global setup, so it cannot run together with ${first.name}. Run its specs in a separate command.`
            )
        }
    }
    const { testDir: _testDir, timeout: _timeout, projects: _projects, ...runLevel } = first.config
    return { ...runLevel, projects: members.flatMap(memberProjects) }
}
