// The person who opens a share link with no account. The app keeps the id, so the same person has the same name at each
// visit. The id proves nothing: each client can send any id of the right form.

import { randomText } from '@tinycld/core/server/internal/sharing/random-text'

const PREFIX = 'anon_'
const VISITOR_ID = /^anon_[A-Za-z0-9]{22}$/

// The place of a word in its list gives the names, so a change of a list gives other names to the visitors that exist
const ADJECTIVES = [
    ['Brave', 'Calm', 'Clever', 'Cosmic', 'Curious', 'Eager', 'Gentle', 'Happy'],
    ['Jolly', 'Keen', 'Lively', 'Lucky', 'Mellow', 'Nimble', 'Plucky', 'Quiet'],
    ['Rapid', 'Sandy', 'Sunny', 'Swift', 'Witty', 'Zesty'],
].flat()
const ANIMALS = [
    ['Otter', 'Falcon', 'Badger', 'Heron', 'Lynx', 'Marmot', 'Narwhal', 'Ocelot'],
    ['Panda', 'Quokka', 'Raccoon', 'Salmon', 'Tapir', 'Urchin', 'Vole', 'Walrus'],
    ['Yak', 'Zebra', 'Beaver', 'Cheetah', 'Dolphin', 'Egret'],
].flat()

export const newVisitorId = (): string => PREFIX + randomText(22)

export const isVisitorId = (text: string): boolean => VISITOR_ID.test(text)

/** The name that all persons see for a visitor, such as "Anon Happy Vole". It comes from the id, so nothing stores it. */
export async function visitorName(id: string): Promise<string> {
    // The engine of the server has no `TextEncoder`
    const bytes = await new Blob([`tinycld:anon-name:${id}`]).arrayBuffer()
    const digest = new DataView(await crypto.subtle.digest('SHA-256', bytes))
    const adjective = ADJECTIVES[digest.getUint32(0) % ADJECTIVES.length]
    const animal = ANIMALS[digest.getUint32(4) % ANIMALS.length]
    return `Anon ${adjective} ${animal}`
}
