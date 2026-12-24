// Pictures for the screens that take one, and the color of a point on the screen.
import { expect, type Locator, type Page } from '@playwright/test'

export interface PictureFile {
    name: string
    mimeType: string
    buffer: Buffer
}

interface Drawing {
    width: number
    height: number
    type?: 'image/png' | 'image/jpeg' | 'image/webp'
    /** `place`: the color of a point tells where it is, red from left to right and green from top to bottom. */
    /** `bands`: four bands of one color each, across the long side. See `BAND_COLORS`. */
    fill?: 'place' | 'nothing' | 'bands' | string
}

/** The colors of `bands`, from the top or from the left. */
export const BAND_COLORS = [
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
    [255, 255, 0],
] satisfies Color[]

/** Draws a picture in the page, so that the browser can also read it. */
export async function drawPicture(
    page: Page,
    { type = 'image/png', fill = 'place', ...size }: Drawing
): Promise<PictureFile> {
    const base64 = await page.evaluate(
        ({ width, height, type, fill, bands }) => {
            const canvas = document.createElement('canvas')
            Object.assign(canvas, { width, height })
            const context = canvas.getContext('2d')
            if (context === null) throw new Error('no canvas')
            const paint = (x1: number, y1: number, color: string) => {
                const gradient = context.createLinearGradient(0, 0, x1, y1)
                gradient.addColorStop(0, '#000')
                gradient.addColorStop(1, color)
                context.fillStyle = gradient
                context.fillRect(0, 0, width, height)
            }
            if (fill === 'place') {
                paint(width, 0, '#f00')
                context.globalCompositeOperation = 'lighter'
                paint(0, height, '#0f0')
            } else if (fill === 'bands') {
                const isTall = height > width
                const [bandWidth, bandHeight] = isTall ? [width, height / 4] : [width / 4, height]
                for (const [at, color] of bands.entries()) {
                    context.fillStyle = `rgb(${color.join(' ')})`
                    const place = isTall ? [0, at * bandHeight] : [at * bandWidth, 0]
                    context.fillRect(place[0], place[1], bandWidth, bandHeight)
                }
            } else if (fill !== 'nothing') {
                context.fillStyle = fill
                context.fillRect(0, 0, width, height)
            }
            return canvas.toDataURL(type, 0.95).split(',')[1]
        },
        { ...size, type, fill, bands: BAND_COLORS }
    )
    const name = `photo.${type.split('/')[1]}`
    return { name, mimeType: type, buffer: Buffer.from(base64, 'base64') }
}

/** The JPEG with the mark of a camera that was held on its side: a reader must turn it by 90 degrees to the right. */
export function turnedByCamera(jpeg: PictureFile): PictureFile {
    const exif = Buffer.from(
        // APP1, 34 bytes, "Exif", big-endian TIFF, one entry: tag 0x0112 (orientation), a short, 6
        'ffe100224578696600004d4d002a00000008000101120003000000010006000000000000',
        'hex'
    )
    const { buffer } = jpeg
    return { ...jpeg, buffer: Buffer.concat([buffer.subarray(0, 2), exif, buffer.subarray(2)]) }
}

/** Selects a file in the dialog that `button` opens, as a user does. */
export async function pickFile(button: Locator, file: PictureFile): Promise<void> {
    const page = button.page()
    const opened = page.waitForEvent('filechooser')
    await button.click()
    const chooser = await opened
    // A real dialog takes the focus of the window and gives it back, and Playwright shows no dialog
    await page.evaluate(() => {
        window.dispatchEvent(new Event('blur'))
        window.dispatchEvent(new Event('focus'))
    })
    await chooser.setFiles(file)
}

/** Gives a function that counts the pictures that the browser keeps for the page. Call it before the page loads the app. */
export async function countKeptPictures(page: Page): Promise<() => Promise<number>> {
    await page.addInitScript(() => {
        const kept = new Set<string>()
        Object.assign(window, { keptPictures: kept })
        const { createObjectURL, revokeObjectURL } = URL
        URL.createObjectURL = source => {
            const url = createObjectURL.call(URL, source)
            kept.add(url)
            return url
        }
        URL.revokeObjectURL = url => {
            kept.delete(url)
            revokeObjectURL.call(URL, url)
        }
    })
    return () =>
        page.evaluate(() => (window as unknown as { keptPictures: Set<string> }).keptPictures.size)
}

type Color = [red: number, green: number, blue: number]

/** The points of `colorsOf`: inside a circle, and away from its edge. */
export const POINTS = [
    [0.5, 0.2],
    [0.2, 0.5],
    [0.5, 0.5],
    [0.8, 0.5],
    [0.5, 0.8],
]

/** The colors of five points of the element, as they are on the screen. */
export async function colorsOf(element: Locator): Promise<Color[]> {
    const shot = await element.screenshot({ animations: 'disabled' })
    return element.page().evaluate(
        async ({ base64, points }) => {
            const image = new Image()
            image.src = `data:image/png;base64,${base64}`
            await image.decode()
            const canvas = document.createElement('canvas')
            Object.assign(canvas, { width: image.width, height: image.height })
            const context = canvas.getContext('2d')
            if (context === null) throw new Error('no canvas')
            context.drawImage(image, 0, 0)
            return points.map(([x, y]) => {
                const at = [Math.floor(x * image.width), Math.floor(y * image.height)] as const
                const [red, green, blue] = context.getImageData(...at, 1, 1).data
                return [red, green, blue] as [number, number, number]
            })
        },
        { base64: shot.toString('base64'), points: POINTS }
    )
}

const farthest = (a: Color[], b: Color[]) =>
    Math.max(...a.flatMap((color, at) => color.map((value, part) => Math.abs(value - b[at][part]))))

/** The element shows these colors. `expected` comes from another size, so a small difference is right. */
export async function expectColors(element: Locator, expected: Color[]): Promise<void> {
    await expect.poll(async () => farthest(await colorsOf(element), expected)).toBeLessThan(10)
}
