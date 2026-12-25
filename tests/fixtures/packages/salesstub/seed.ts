import { defineSeed } from '@ferrobase/client/seed'

/**
 * The one floor, which the header line of "Stub calendar year" looks up: 1,234.56 USD. A spec makes each team, sale and
 * return in the app.
 */
export default defineSeed(async ctx => {
    await ctx.put('salesstub/floors', {
        id: ctx.id('floor'),
        name: 'Stub floor',
        floor: 123456,
        currency: 'USD',
    })
})
