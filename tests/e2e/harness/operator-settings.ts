/** The settings as an operator gives them. A test server takes them from the environment of this process. */
export async function withSettings<T>(
    settings: Record<string, string>,
    run: () => Promise<T>
): Promise<T> {
    const before = Object.keys(settings).map(name => [name, process.env[name]] as const)
    Object.assign(process.env, settings)
    try {
        return await run()
    } finally {
        for (const [name, value] of before) {
            if (value === undefined) delete process.env[name]
            else process.env[name] = value
        }
    }
}
