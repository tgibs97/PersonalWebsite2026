import { useState } from 'react'

/*
 * Trent's Letterboxd score and review for a film, as the Shelf's card shows them (and the Shelf Manager checks them).
 * The Worker (worker/letterboxd.ts) does the matching.
 */

export interface FilmReview {
  name: string
  year: number | null
  rating: number | null
  review: string
  spoilers: boolean
  url: string
}

export interface Reviews {
  /** The page to link to, or ''. */
  link: string
  film: FilmReview | null
  /** For a box set: one entry per title listed. */
  contents: (FilmReview | null)[]
}

export async function fetchReviews(itemId: string): Promise<Reviews | null> {
  try {
    const res = await fetch(`/api/shelf/reviews/${itemId}`, { credentials: 'same-origin' })
    const data = (await res.json()) as Reviews & { ok?: boolean }
    return res.ok && data.ok ? data : null
  } catch {
    return null
  }
}

/** Letterboxd's stars: half a star to five. Nothing for an unrated film. */
export function Stars({ rating }: { rating: number | null }) {
  if (rating === null) return null
  return (
    <span className="sh-stars" role="img" aria-label={`${rating} out of 5 stars`} title={`${rating} out of 5`}>
      {'★'.repeat(Math.floor(rating))}
      {rating % 1 ? '½' : ''}
    </span>
  )
}

/** The box under a film's details: the score, the words (kept back if they give things away) and the link. */
export function Review({ film, link, heading }: { film: FilmReview | null; link: string; heading?: string }) {
  const [shown, setShown] = useState(false)
  return (
    <section className="sh-review sh-review-box" aria-label="Trent’s review">
      {film && (
        <h3 className="sh-review-head">
          <span>{heading ?? (film.review ? 'Trent’s review' : 'Trent’s score')}</span>
          <Stars rating={film.rating} />
        </h3>
      )}
      {film?.review &&
        (film.spoilers && !shown ? (
          <button type="button" className="xp-button sh-small sh-spoil" onClick={() => setShown(true)}>
            Show review (contains spoilers)
          </button>
        ) : (
          <p className="sh-review-text">{film.review}</p>
        ))}
      {link && (
        <a className="sh-review-link" href={link} target="_blank" rel="noopener noreferrer">
          {film ? 'Read it on Letterboxd' : 'See it on Letterboxd'} ↗
        </a>
      )}
    </section>
  )
}
