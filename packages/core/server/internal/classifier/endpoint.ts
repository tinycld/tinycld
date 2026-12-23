const isLoopback = (host: string) =>
    host === 'localhost' || host === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(host)

/** Whether the key may go there. Only on the same machine can it go with no encryption. */
export function isSafeEndpoint(address: string): boolean {
    if (!URL.canParse(address)) return false
    const { protocol, hostname, username, password } = new URL(address)
    if (username !== '' || password !== '') return false
    return protocol === 'https:' || (protocol === 'http:' && isLoopback(hostname))
}
