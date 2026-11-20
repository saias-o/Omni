/**
 * The addresses that start a navigation, per app, with nothing left to tap.
 *
 * Every one of these is chosen because it begins the route rather than
 * offering it. The difference is the whole feature:
 *
 *   google.navigation:q=…   starts turn-by-turn in Maps immediately.
 *   geo:0,0?q=…             opens a search result and waits to be tapped.
 *   waze://?q=…&navigate=yes  navigates; without navigate=yes it only searches.
 *
 * On a computer there is no turn-by-turn to start, so the web links are the
 * honest equivalent: the route, laid out, on the machine that is not in the
 * car. `dir_action=navigate` asks Maps for the navigation view, which is as
 * far as a browser goes.
 *
 * Browser-safe.
 */

/** The two the user asked for; the order is the fallback order. */
export const NAVIGATION_APPS = ['maps', 'waze']

export const TRAVEL_MODES = ['drive', 'walk', 'bike']

/** Maps' own single letters, and the web parameter's whole words. */
const MAPS_MODE = { drive: 'd', walk: 'w', bike: 'b' }
const WEB_MODE = { drive: 'driving', walk: 'walking', bike: 'bicycling' }

/**
 * Where to send the device for one destination.
 *
 * `native` is the scheme that belongs to the app on a phone, `web` the page
 * that does as much as a browser can. A device uses whichever it has.
 *
 * Waze is a driving app and takes no mode; asking it to walk somewhere is
 * answered by the caller choosing Maps instead, not by a parameter it would
 * ignore.
 */
export function navigationLinks(destination, { app = 'maps', mode = 'drive' } = {}) {
  const where = String(destination ?? '').replace(/\s+/g, ' ').trim()
  if (!where) throw new Error('Give the address or the place to navigate to.')
  if (where.length > 300) throw new Error('That destination is too long to be an address.')

  const chosen = NAVIGATION_APPS.includes(app) ? app : 'maps'
  const travel = TRAVEL_MODES.includes(mode) ? mode : 'drive'
  const q = encodeURIComponent(where)

  if (chosen === 'waze') {
    return {
      app: 'waze',
      package: 'com.waze',
      native: `waze://?q=${q}&navigate=yes`,
      web: `https://waze.com/ul?q=${q}&navigate=yes`,
      destination: where,
      mode: 'drive',
    }
  }
  return {
    app: 'maps',
    package: 'com.google.android.apps.maps',
    native: `google.navigation:q=${q}&mode=${MAPS_MODE[travel]}`,
    web: `https://www.google.com/maps/dir/?api=1&destination=${q}&travelmode=${WEB_MODE[travel]}&dir_action=navigate`,
    destination: where,
    mode: travel,
  }
}
