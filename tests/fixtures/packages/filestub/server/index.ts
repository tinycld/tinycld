import { files, routes } from 'ferrobase:server'
import { embedImages } from '@tinycld/core/server/file-viewer/embed-images'

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' }
const escaped = (text: string) => text.replace(/[&<>]/g, character => ENTITIES[character])

// Makes a document of a file: a picture, or a text with a paragraph for each line. Each file of the specs is for each
// user, so it checks no access: a real package must.
routes.get('/render/:file', async (request, { params }) => {
    const isEmbedded = new URL(request.url).searchParams.get('images') === 'embed'
    const parts = (await pictureOf(params.file, isEmbedded)) ?? (await linesOf(params.file))
    return new Response(new Blob(parts), {
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
    })
})

/** Null for a file that is no picture. One over a limit of core has its signed address. */
async function pictureOf(fileId: string, isEmbedded: boolean): Promise<string[] | null> {
    const readableFileIds = [fileId]
    const image = (await embedImages({ files }, readableFileIds)).get(fileId)
    if (image === undefined) return null
    if ('reason' in image && image.reason === 'not_an_image') return null
    const address = isEmbedded && 'data' in image ? image.data : await files.url(fileId)
    return ['<img alt="The order" src="', address, '">']
}

async function linesOf(fileId: string): Promise<string[]> {
    const { body } = await files.get(fileId)
    const lines = (await new Response(body).text()).split('\n')
    return lines.map(line => `<p>${escaped(line)}</p>`)
}
