import { describe, expect, it } from 'vitest'
import { alignChapters, cleanChapterName, htmlToText, isPlaceholderName, narratorNames, sameLength, sameWork } from '@/lib/audiobookMatch'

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
      score: 4 / 6,
    })
  })

  it('refuses a different recording', () => {
    expect(alignChapters(starts, 8982, catalogue.map(c => ({ ...c, length: c.length * 1.07 })))).toBeNull()
    expect(alignChapters([0], 8982, catalogue)).toBeNull()
    expect(alignChapters(starts, 8982, [])).toBeNull()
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
