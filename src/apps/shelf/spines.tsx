import { useState, type CSSProperties } from 'react'
import { LoadingImage } from '../../os/Spinner'
import { caseOf, CriterionC, hueOf, inkOn, sideColorFor, thickness, type Box, type CaseModel } from './cases'
import '../../styles/spines.css'

/*
 * "Spine view": each item seen from the side, as on a real shelf. A spine is the case's plastic round a paper insert
 * with the platform or format at the top, the title running down, and a little of the cover's picture at the foot. The
 * insert takes the cover's main colour, worked out in the browser from that picture. A box set shows the same side it
 * has in cover view. A steelbook is the odd one out: a metal tin, drawn from a photo of real ones. Nobody has to supply
 * spine pictures.
 */

/** What is printed at the top of a spine, by case model. A spine is narrow, so two words stack. */
const CAPS: Record<string, string> = {
  ps5: 'PS5',
  ps4: 'PS4',
  ps3: 'PS3',
  'xbox-series': 'Xbox',
  'xbox-one': 'Xbox',
  'xbox-360': '360',
  switch: '', // a drawn logo instead (spines.css)
  switch2: '2', // drawn as Switch 2's logo (Switch2Logo)
  'wii-u': 'Wii U',
  wii: 'Wii',
  '3ds': '3DS',
  pc: 'PC',
  bluray: 'Blu ray',
  uhd: '4K UHD',
  dvd: 'DVD',
}

/** Switch 2's logo, drawn from a picture of it: an outlined joy-con half with its stick, a solid one, and the 2. */
function Switch2Logo() {
  return (
    <svg className="sp-s2" viewBox="33 36 342 190" fill="currentColor">
      <path d="M114.5 44.5H81A39.5 39.5 0 0 0 41.5 84V178A39.5 39.5 0 0 0 81 217.5H114.5Z" fill="none" stroke="currentColor" strokeWidth="17" />
      <circle cx="74" cy="97" r="17" />
      {/* The second circle is a hole in the solid half. */}
      <path fillRule="evenodd" d="M134 36H166A52 52 0 0 1 218 88V174A52 52 0 0 1 166 226H134ZM173 133a17 17 0 1 0 .01 0Z" />
      <path d="M237 95C240 58 268 36 306 36C346 36 373 61 373 97C373 121 362 137 342 155L299 191H374V226H236V195L309 127C322 115 329 108 329 96C329 82 319 74 306 74C292 74 282 83 281 97Z" />
    </svg>
  )
}

/** How tall a model stands beside the others: a DVD-shaped case is 190 mm, a Blu-ray-sized one 171 mm, a 3DS 137 mm. */
export const spineHeight = (model: CaseModel, shelf: number) => Math.round(shelf * (model.ratio === 0.71 ? 1 : model.ratio === 0.86 ? 0.74 : 0.9))

/**
 * How wide a spine is. `min` keeps a single one wide enough for a finger; a box set is so many of those wide
 * (see `thickness`), but never wider than `max`, the shelf it stands on.
 */
export function spineWidth(model: CaseModel, shelf: number, box: Box | undefined, min: number, max = Infinity) {
  const share = model.id === 'steelbook' ? 0.13 : model.id.startsWith('switch') ? 0.1 : 0.115
  const single = Math.max(Math.round(shelf * share), min)
  return box ? Math.min(Math.round(single * thickness(box.count)), max) : single
}

/** Colours already worked out, by picture address, so scrolling or re-sorting doesn't start over. */
const colours = new Map<string, string>()

/**
 * The colour a cover is mostly made of, as #rrggbb. Pixels are sorted into coarse groups, vivid ones counting for more
 * (so a picture on a dull ground still gets a colour of its own), and the heaviest group's average wins.
 */
function mainColour(img: HTMLImageElement): string | null {
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 24
    canvas.height = 32
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) return null
    context.drawImage(img, 0, 0, 24, 32)
    // The top is left out: a real cover has its platform strip printed there.
    const { data } = context.getImageData(0, 5, 24, 27)
    const groups = new Map<number, { weight: number; count: number; sum: [number, number, number] }>()
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]]
      const max = Math.max(r, g, b)
      const vivid = max === 0 ? 0 : ((max - Math.min(r, g, b)) / max) * (max / 255)
      const key = ((r >> 6) << 4) | ((g >> 6) << 2) | (b >> 6)
      const group = groups.get(key) ?? { weight: 0, count: 0, sum: [0, 0, 0] }
      group.weight += 1 + vivid * 2
      group.count += 1
      group.sum = [group.sum[0] + r, group.sum[1] + g, group.sum[2] + b]
      groups.set(key, group)
    }
    const best = [...groups.values()].sort((a, b) => b.weight - a.weight)[0]
    return best ? `#${best.sum.map((v) => Math.round(v / best.count).toString(16).padStart(2, '0')).join('')}` : null
  } catch {
    return null
  }
}

/** "X-Men: First Class" as ["X-Men", "First Class"]: a steelbook sets the name large and the rest small beside it. */
function splitTitle(title: string): [string, string] {
  const parts = /^(.{2,}?)(?::\s+|\s+[-–—]\s+)(.+)$/.exec(title)
  return parts ? [parts[1], parts[2]] : [title, '']
}

interface SpineProps {
  model: CaseModel
  /** The platform or format, which a steelbook (whose model doesn't say) prints at its top. */
  platform: string
  title: string
  /** The cover picture's address: its colour and a little of it are used. */
  cover?: string | null
  /** The height in px of the tallest kind of case on this shelf. */
  shelf: number
  box?: Box
  /** The narrowest it may be, in px. */
  min?: number
  /** The widest, in px (a very large box set on a small screen). */
  max?: number
}

export function Spine({ model, platform, title, cover, shelf, box, min = 0, max }: SpineProps) {
  const [sampled, setSampled] = useState<{ cover: string; colour: string } | null>(null)
  const height = spineHeight(model, shelf)
  const width = spineWidth(model, shelf, box, min, max)
  const picture = !box && cover ? cover : null

  // A box set's side is the colour chosen for it. Otherwise the cover's colour; with no cover, one from the title.
  const found = picture ? (sampled?.cover === picture ? sampled.colour : colours.get(picture)) : undefined
  const colour = box ? sideColorFor(model, box.color) : picture ? (found ?? '#3a3a40') : `hsl(${hueOf(title)} 45% 30%)`
  const ink = colour.startsWith('#') ? inkOn(colour) : '#fff'

  const criterion = model.id === 'criterion' || !!box?.criterion
  const cap = CAPS[model.id]

  // The lettering shrinks to fit the room between the top and the foot. A name too long for that at a readable size
  // runs down in two columns (as real spines do), and only an enormous one is cut short.
  const room = height * 0.82 - (picture ? width : 0) - 8
  const length = Math.max(title.length, 1) * 0.7 // roughly the name's length, as a multiple of the letter size
  const columns = length * 8.5 > room && width >= 20 ? 2 : 1
  const size =
    columns === 1
      ? Math.max(7, Math.min(box ? 14 : 12, width * 0.5, room / length))
      : // (Breaking between words wastes a little of each column.)
        Math.max(6.5, Math.min(box ? 11 : 9, (width - 3) / 2.25, (room * 1.8) / length))

  const art = picture && (
    <LoadingImage
      src={picture}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      onLoad={(e) => {
        const main = colours.get(picture) ?? mainColour(e.currentTarget)
        if (!main) return
        colours.set(picture, main)
        setSampled({ cover: picture, colour: main })
      }}
    />
  )

  if (model.id === 'steelbook' && !box) {
    const format = caseOf(platform, '').id
    const badge = format === 'switch2' ? <Switch2Logo /> : format === 'switch' ? 'Switch' : CAPS[format]
    const [name, rest] = splitTitle(title)
    const inner = width * 0.74 // the printed panel's width
    const space = height * 0.9 - 20 - (picture ? inner : 0)
    const nameLength = Math.max(name.length, 1) * 0.7
    const two = !rest && nameLength * 8 > space
    const nameSize = two
      ? Math.max(6, Math.min(8, inner / 2.3, (space * 1.8) / nameLength))
      : Math.max(6.5, Math.min(inner * (rest ? 0.56 : 0.64), space / nameLength))
    const restSize = Math.max(5, Math.min(inner * 0.32, space / (Math.max(rest.length, 1) * 0.8)))
    return (
      <span
        className="sp sp-steel"
        // The picture wraps round the tin once it has loaded (the little one at the foot shows the wait).
        style={{ width, height, '--insert': colour, '--ink': ink, ...(picture && found ? { '--art': `url("${picture}")` } : {}) } as CSSProperties}
        aria-hidden="true"
      >
        <span className="sp-shell back" />
        <span className="sp-shell front" />
        <span className="sp-panel">
          {badge && <span className="sp-badge">{badge}</span>}
          <span className="sp-name">
            <span className="sp-words">
              <span className={`sp-main${two ? ' long' : ''}`} style={{ fontSize: nameSize }}>
                {name}
              </span>
              {rest && (
                <span className="sp-rest" style={{ fontSize: restSize }}>
                  {rest}
                </span>
              )}
            </span>
          </span>
          {art && <span className="sp-emblem">{art}</span>}
        </span>
      </span>
    )
  }

  return (
    <span
      className={`sp cs-${model.id}${box ? ' sp-box' : ''}`}
      style={{ width, height, '--insert': colour, '--ink': ink } as CSSProperties}
      aria-hidden="true"
    >
      <span className="sp-insert">
        {criterion ? (
          <svg className="sp-crit" viewBox="0 0 10 10">
            <CriterionC x={5} y={5} r={3.3} />
          </svg>
        ) : (
          !box && cap !== undefined && <span className="sp-cap">{model.id === 'switch2' ? <Switch2Logo /> : cap}</span>
        )}
        <span className={`sp-title${columns > 1 ? ' long' : ''}`} style={{ fontSize: size }}>
          {title}
        </span>
        {box && model.label && <span className="sp-format">{model.label}</span>}
        {art && <span className="sp-art">{art}</span>}
      </span>
    </span>
  )
}
