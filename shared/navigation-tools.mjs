/**
 * `navigate`: one tool, three fields, no tap.
 *
 * Kept deliberately small. The small model on the phone reads the name, the
 * one-line description and the parameters — the guide below is only ever seen
 * by a large model, which is the whole reason the guide can be long. So the
 * part Gemma pays for is: a destination, which app, and how you are
 * travelling, all three obvious from the sentence that asked for it.
 *
 * The device supplies `navigate(link)`, which launches it. Building the link
 * is shared because knowing that `google.navigation:` starts a route while
 * `geo:` only offers one is knowledge about navigation, not about a phone.
 *
 * Browser-safe.
 */

import { navigationLinks, NAVIGATION_APPS, TRAVEL_MODES } from './navigation.mjs'

export const NAVIGATION_TOOLS = new Set(['navigate'])

const GUIDE = `Starts the route immediately — there is no "go" left to press. Treat it the
way you would treat sending a message: it does something in the world, so be
sure of the destination before you call it.

  destination  Exactly what they said, with whatever detail they gave: "12 rue
               de Rivoli, Paris", "la gare de Lyon", "chez Marc" if that is an
               address your memory holds. Do not invent a street number, a
               postcode or a city they did not say — the apps search better
               than any guess you could make, and a wrong number sends them to
               a wrong street.
  app          Waze when they say Waze, or for traffic and speed traps. Maps
               otherwise, and always for walking, cycling and public
               transport, which Waze does not do.
  mode         drive unless they said on foot or by bike.

If the app they asked for is not installed, the other one is used and the
answer says so. On a computer there is no turn-by-turn: the route opens in the
browser instead, which the answer also says.

Say where you are sending them, in a few words. They are about to drive.`

/**
 * @param {(link: object) => Promise<string>} navigate  The device's launcher.
 */
export function navigationTools(navigate) {
  return [
    {
      name: 'navigate',
      // Four words longer than this and the phone's own model loses a line of
      // conversation for it: every schema is weighed against a window of six
      // kilobytes that the question and the answer share. The enums carry the
      // meaning the descriptions would have — `maps`, `waze`, `walk` need no
      // gloss — and everything a large model should know is in the guide,
      // which only a large model is ever sent.
      description: 'Start navigation to an address, in Maps or Waze.',
      guide: GUIDE,
      parameters: {
        type: 'object',
        required: ['destination'],
        properties: {
          destination: { type: 'string' },
          app: { type: 'string', enum: NAVIGATION_APPS },
          mode: { type: 'string', enum: TRAVEL_MODES },
        },
      },
      // async, so a destination the model forgot comes back as a rejected
      // call like any other tool failure rather than as a synchronous throw
      // from inside the loop that called it.
      run: async ({ destination, app, mode } = {}) => navigate(navigationLinks(destination, { app, mode })),
    },
  ]
}
