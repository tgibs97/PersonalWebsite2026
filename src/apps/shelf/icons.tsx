import type { IconArt } from '../../os/types'

/** The Shelf: a little wooden bookcase with a game, a film and a steelbook standing in it. */
export const shelfIcon: IconArt = {
  art: (
    <>
      <defs>
        <linearGradient id="ic-sh-wood" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#b9814a" />
          <stop offset="1" stopColor="#7f5128" />
        </linearGradient>
        <linearGradient id="ic-sh-steel" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f2f2f6" />
          <stop offset=".5" stopColor="#9c9ca6" />
          <stop offset="1" stopColor="#dcdce2" />
        </linearGradient>
      </defs>
      <rect x="5" y="5" width="38" height="38" rx="2" fill="#4a2e19" stroke="#2c1a0e" />
      {/* the top row */}
      <rect x="9" y="10" width="9" height="12" rx="1" fill="#0070d1" stroke="#003a70" strokeWidth=".7" />
      <rect x="9" y="10" width="9" height="2.4" fill="#fff" opacity=".85" />
      <rect x="20" y="9" width="8" height="13" rx="1" fill="#1b57a6" stroke="#0b2f63" strokeWidth=".7" />
      <rect x="30" y="11" width="9" height="11" rx="1" fill="url(#ic-sh-steel)" stroke="#55555e" strokeWidth=".7" />
      <rect x="7" y="22" width="34" height="3" fill="url(#ic-sh-wood)" />
      {/* the bottom row */}
      <rect x="9" y="29" width="8" height="12" rx="1" fill="#e60012" stroke="#70000a" strokeWidth=".7" />
      <rect x="19" y="30" width="9" height="11" rx="1" fill="#15171c" stroke="#000" strokeWidth=".7" />
      <rect x="19" y="30" width="9" height="2.2" fill="#2f7fe0" />
      <rect x="30" y="28" width="9" height="13" rx="1" fill="#107c10" stroke="#074207" strokeWidth=".7" />
      <rect x="7" y="41" width="34" height="3" fill="url(#ic-sh-wood)" />
    </>
  ),
}
