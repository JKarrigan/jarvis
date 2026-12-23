import { describe, expect, it } from 'vitest'
import { alignChapters, chooseNames, cleanChapterName, htmlToText, isPlaceholderName, narratorNames, sameLength, sameWork } from '@/lib/audiobookMatch'

describe('editions', () => {
  it('compares titles without subtitles, accents or notes', () => {
    expect(sameWork('Harry Potter and the Philosopher’s Stone (Narrated by Stephen Fry)', "Harry Potter and the Philosopher's Stone")).toBe(true)
    expect(sameWork('Dune: Book One', 'Dune')).toBe(true)
    expect(sameWork('Dune Messiah', 'Children of Dune')).toBe(false)
    expect(sameWork('', 'Dune')).toBe(false)
  })

  it('tells recordings apart by length', () => {
    expect(sameLength(30330, 505)).toBe(true) // Stephen Fry
    expect(sameLength(30330, 498)).toBe(false) // Jim Dale
    expect(sameLength(30330, undefined)).toBe(false)
  })
})

describe('alignChapters', () => {
  // A real pairing: the file merges the opening credits into chapter one.
  const starts = [0, 1925, 3255, 4772, 6242, 8886]
  const catalogue = [
    { title: 'Opening Credits', length: 61 }, { title: 'Chapter 1: The Boy Who Lived', length: 1900 },
    { title: 'Chapter 2: The Vanishing Glass', length: 1330 }, { title: 'Chapter 3: The Letters from No One', length: 1517 },
    { title: 'Chapter 4: The Keeper of the Keys', length: 1470 }, { title: 'Chapter 5: Diagon Alley', length: 2644 },
    { title: 'End Credits', length: 81 },
  ]

  it('names merged and unmatched chapters by where they fall', () => {
    expect(alignChapters(starts, 8982, catalogue)).toEqual({
      titles: ['The Boy Who Lived', 'The Vanishing Glass', 'The Letters from No One', 'The Keeper of the Keys', 'Diagon Alley', 'End Credits'],
      score: 6961 / 8982,
      matches: 4,
    })
  })

  it('refuses a different recording', () => {
    expect(alignChapters(starts, 8982, catalogue.map(c => ({ ...c, length: c.length * 1.07 })))).toBeNull()
    expect(alignChapters([0], 8982, catalogue)).toBeNull()
    expect(alignChapters(starts, 8982, [])).toBeNull()
  })
})

describe('alignChapters across editions', () => {
  // A real pairing (Rob Inglis): the file cuts long chapters into tracks and has no foreword.
  const starts = [0, 60, 99.3, 415.4, 2351.1, 4222.8, 6185.4, 8332.2, 11841.1]
  const longer = [
    { title: 'Foreword', length: 676.1 }, { title: '1. Concerning Hobbits', length: 1328.2 }, { title: 'Of the Finding of the Ring', length: 960.7 },
    { title: 'Chapter 1: A Long-Expected Party', length: 4117.2 }, { title: 'Chapter 2: The Shadow of the Past', length: 4112.4 },
    { title: 'Chapter 3: Three Is Company', length: 3511.3 }, { title: 'Chapter 4: A Short Cut to Mushrooms', length: 2088.1 },
  ]

  it('spreads a chapter over its tracks and leaves the unknown opening unnamed', () => {
    const a = alignChapters(starts, 13932.6, longer)
    expect(a?.titles).toEqual([
      '', '', 'A Long-Expected Party', 'A Long-Expected Party', 'A Long-Expected Party',
      'The Shadow of the Past', 'The Shadow of the Past', 'Three Is Company', 'A Short Cut to Mushrooms',
    ])
    expect(chooseNames([a!.titles, ['Book One', 'Book One', 'Chapter 1', 'x', 'x', 'x', 'x', 'x', 'x']], starts)?.slice(0, 4))
      .toEqual(['Book One (part 1)', 'Book One (part 2)', 'A Long-Expected Party (part 1)', 'A Long-Expected Party (part 2)'])
  })

  it('takes bare chapter numbers only when they cannot be off by one', () => {
    const plain = ['Chapter 1', 'Chapter 2', 'Chapter 3']
    expect(chooseNames([plain], [0, 747, 1502])).toEqual(plain)
    expect(chooseNames([plain], [0, 48, 2527])).toBeUndefined() // the first track is credits
    expect(chooseNames([['Chapter 1', 'Chapter 2', 'Chapter 1']], [0, 747, 1502])).toBeUndefined()
    expect(chooseNames([], [0, 747])).toBeUndefined()
  })
})

describe('text', () => {
  it('cleans chapter names', () => {
    expect(cleanChapterName('1: The Boy Who Lived')).toBe('The Boy Who Lived')
    expect(cleanChapterName('Chapter Twenty-One - Home')).toBe('Home')
    expect(cleanChapterName('Chapter 7')).toBe('Chapter 7')
    expect(cleanChapterName('1984 was a year')).toBe('1984 was a year')
  })

  it('spots names that say nothing', () => {
    expect(['Track 1', 'Chapter 12', '003'].every(isPlaceholderName)).toBe(true)
    expect(isPlaceholderName('Platform 9')).toBe(false)
  })

  it('turns catalogue HTML into paragraphs', () => {
    expect(htmlToText('<p><b>One</b> &amp; two&#8217;s</p><p>Three<br/>four</p>')).toBe('One & two’s\n\nThree\n\nfour')
  })

  it('lists narrators', () => {
    expect(narratorNames(['A', 'B', 'B', 'C'])).toBe('A, B and C')
    expect(narratorNames(['A', 'B', 'C', 'D', 'E', 'F'])).toBe('A, B, C, D and others')
    expect(narratorNames([])).toBe('')
  })
})
