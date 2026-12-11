import type { LibraryWork } from '@/lib/library'
import {
  cardAspectRatio,
  distributeMasonryColumns,
  estimateCardHeight,
  libraryQueryString,
  masonryColumnCount,
  viewFromParams,
} from './masonry'

const makeWork = (over: Partial<LibraryWork>): LibraryWork => ({
  id: 'w1',
  k: 'essay',
  t: 'Meditations On Moloch',
  s: 'Slate Star Codex',
  d: '',
  u: 'https://example.org',
  n: 20,
  tw: 30,
  l: 100,
  f: 1500000000,
  la: 1700000000,
  by: 'link',
  ...over,
})

describe('masonry layout helpers', () => {
  it('picks responsive column counts across widths', () => {
    expect(masonryColumnCount(360)).toBe(2)
    expect(masonryColumnCount(480)).toBe(3)
    expect(masonryColumnCount(740)).toBe(4)
    expect(masonryColumnCount(1020)).toBe(5)
    expect(masonryColumnCount(1280)).toBe(5)
  })

  it('uses taller aspect ratios for portrait books/films than videos', () => {
    expect(cardAspectRatio('book')).toBeGreaterThan(cardAspectRatio('music'))
    expect(cardAspectRatio('music')).toBeGreaterThan(cardAspectRatio('video'))
  })

  it('places top-ranked items left-to-right across the first row', () => {
    const works = [1, 2, 3, 4, 5].map((n) => makeWork({ id: `w${n}` }))
    const cols = distributeMasonryColumns(works, 5)
    expect(cols.map((c) => c[0]?.id)).toEqual(['w1', 'w2', 'w3', 'w4', 'w5'])
  })

  it('balances tall portrait cards against shorter typographic cards', () => {
    const tallBook = makeWork({ id: 'book', k: 'book', im: 'https://img/book.jpg' })
    const shortIdea = makeWork({ id: 'idea1', k: 'wiki', t: 'E-Prime' })
    const nextIdea = makeWork({ id: 'idea2', k: 'wiki', t: 'Lindy effect' })
    const cols = distributeMasonryColumns([tallBook, shortIdea, nextIdea], 2)
    expect(estimateCardHeight(tallBook)).toBeGreaterThan(estimateCardHeight(shortIdea))
    // Column 0 has the tall book; column 1 gets both shorter ideas.
    expect(cols[0].map((w) => w.id)).toEqual(['book'])
    expect(cols[1].map((w) => w.id)).toEqual(['idea1', 'idea2'])
  })

  it('keeps existing column assignments stable when appending more works', () => {
    const all = Array.from({ length: 30 }, (_, i) =>
      makeWork({
        id: `w${i}`,
        k: i % 3 === 0 ? 'book' : i % 3 === 1 ? 'video' : 'wiki',
        im: i % 2 === 0 ? `https://img/${i}.jpg` : undefined,
        d: i % 3 === 2 ? 'Short encyclopedia summary for this concept.' : '',
      }),
    )
    const firstBatch = distributeMasonryColumns(all.slice(0, 15), 4)
    const expanded = distributeMasonryColumns(all, 4)

    for (let c = 0; c < 4; c += 1) {
      const prefix = expanded[c].slice(0, firstBatch[c].length).map((w) => w.id)
      expect(prefix).toEqual(firstBatch[c].map((w) => w.id))
    }
  })

  it('round-trips the view mode through the query string and drops the default', () => {
    expect(viewFromParams(new URLSearchParams(''))).toBe('masonry')
    expect(viewFromParams(new URLSearchParams('view=list'))).toBe('list')
    expect(viewFromParams(new URLSearchParams('view=unknown'))).toBe('masonry')

    const defaults = { kind: '' as const, q: '', sort: 'characteristic' as const }
    expect(libraryQueryString(defaults, 'masonry')).toBe('')
    expect(libraryQueryString(defaults, 'list')).toBe('?view=list')
    expect(
      libraryQueryString({ kind: 'book', q: 'dune', sort: 'members' }, 'list'),
    ).toBe('?kind=book&q=dune&sort=members&view=list')
    expect(
      libraryQueryString({ kind: 'book', q: '', sort: 'characteristic' }, 'masonry'),
    ).toBe('?kind=book')
  })
})
