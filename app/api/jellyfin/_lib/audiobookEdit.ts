import type { AudiobookEdit } from '@/app/_components/media/types'

/** The valid, capped fields of a client-supplied edit; anything else is dropped. */
export function parseAudiobookEdit(body: AudiobookEdit): AudiobookEdit {
  const edit: AudiobookEdit = {}
  if (typeof body.author === 'string' && body.author.trim()) edit.author = body.author.trim().slice(0, 200)
  if (typeof body.narrator === 'string') edit.narrator = body.narrator.slice(0, 200)
  if (typeof body.synopsis === 'string') edit.synopsis = body.synopsis.slice(0, 20_000)
  if (body.year === null || (typeof body.year === 'number' && Number.isInteger(body.year) && body.year > 0 && body.year < 3000)) edit.year = body.year
  if (Array.isArray(body.chapterTitles) && body.chapterTitles.length <= 2000 && body.chapterTitles.every(t => typeof t === 'string')) {
    edit.chapterTitles = body.chapterTitles
  }
  return edit
}
