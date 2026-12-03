import type { Kind } from './cases'

/*
 * A link can say how the Media Shelf should open: /shelf#FilmsTV#Spines. The words after the #s come in any order and
 * either may be left out: All, Games or FilmsTV, and Covers or Spines. This is only where the shelf starts; whoever
 * follows the link can still change it. The part after the # never reaches the Worker, and the log-on screen reloads
 * the same address, so it is still there once they are in.
 */

export interface ShelfLink {
  kind?: 'all' | Kind
  view?: 'covers' | 'spines'
}

const WORDS: Record<string, ShelfLink> = {
  all: { kind: 'all' },
  games: { kind: 'game' },
  filmstv: { kind: 'film' },
  films: { kind: 'film' },
  covers: { view: 'covers' },
  spines: { view: 'spines' },
}

export function parseShelfLink(hash: string): ShelfLink {
  let text = hash
  try {
    // Some apps send the second # on as %23.
    text = decodeURIComponent(hash)
  } catch {
    // A stray % is read as it stands.
  }
  return text.split('#').reduce<ShelfLink>((link, part) => {
    // "Films&TV" and "filmstv" are the same word.
    const word = part.toLowerCase().replace(/[^a-z]/g, '')
    return Object.hasOwn(WORDS, word) ? { ...link, ...WORDS[word] } : link
  }, {})
}

/** What the address asked for when the page loaded, read before anything rewrites it. */
let arrived: ShelfLink = /^\/+shelf\/*$/.test(window.location.pathname) ? parseShelfLink(window.location.hash) : {}

export const arrivingLink = () => arrived

/** Called once the shelf has opened that way, so closing and reopening it starts as usual. */
export const forgetArrivingLink = () => {
  arrived = {}
}
