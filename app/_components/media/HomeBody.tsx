'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AnimatePresence, motion } from 'framer-motion'
import { useMedia } from './MediaProvider'
import type { ReelTitle, ContinueItem, CollectionSummary, Audiobook, Ebook } from './types'
import { recommendations, type UserView } from './selectors'
import { HomeHero } from './HomeHero'
import { PosterCard, CollectionCard, Row, SectionHeader } from './ReelCards'
import { ContinueCard } from './ContinueCard'
import { useFilteredLibrary, LibrarySection } from './library'
import { AudiobookCard, inProgress } from './audiobooks/AudiobookCard'
import { ListenCard } from './audiobooks/ListenCard'
import { BookCard } from './books/BooksView'

export function HomeBody({
  featured, resume, catalog, collections, audiobooks, ebooks,
}: { featured: ReelTitle[]; resume: ContinueItem[]; catalog: ReelTitle[]; collections: CollectionSummary[]; audiobooks: Audiobook[]; ebooks: Ebook[] }) {
  const { isWatched, isFavorite, watchlist } = useMedia()
  const view: UserView = useMemo(() => ({
    watched: (t) => isWatched(t.id, t.watched),
    favorite: (t) => isFavorite(t.id, t.favorite),
  }), [isWatched, isFavorite])

  const lib = useFilteredLibrary(catalog)

  const router = useRouter()
  const [clearedResume, setClearedResume] = useState<Set<string>>(() => new Set())
  const resumeShown = useMemo(() => resume.filter(r => !clearedResume.has(r.id)), [resume, clearedResume])

  const listening = useMemo(
    () => audiobooks
      .filter(b => inProgress(b, b.position))
      .sort((a, b) => (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0)),
    [audiobooks],
  )

  // Newest first, like the shelf itself; the rest is one tap away under "See all".
  const shelf = useMemo(
    () => [...audiobooks].sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0)).slice(0, 18),
    [audiobooks],
  )

  const readingNow = useMemo(
    () => ebooks.filter(b => !b.finished && (b.page ?? 1) > 1).sort((a, b) => (b.readAt ?? 0) - (a.readAt ?? 0)),
    [ebooks],
  )

  const recentlyAdded = useMemo(
    // Newest first (far left), by precise add time so same-day items still order correctly.
    () => [...catalog].sort((a, b) => (b.addedAt ?? -Infinity) - (a.addedAt ?? -Infinity)).slice(0, 14),
    [catalog],
  )
  const watchlistTitles = useMemo(() => {
    const byId = new Map(catalog.map(t => [t.id, t]))
    return watchlist.map(id => byId.get(id)).filter((t): t is ReelTitle => Boolean(t))
  }, [catalog, watchlist])
  const recs = useMemo(() => recommendations(catalog, view), [catalog, view])

  const showRows = !lib.filtersActive

  return (
    <div className="pb-16">
      {showRows && featured.length > 0 && <HomeHero titles={featured} />}

      <div className="space-y-10 pt-8">
        {showRows && resumeShown.length > 0 && (
          <section>
            <SectionHeader title="Continue watching" />
            <Row>
              <AnimatePresence initial={false}>
                {resumeShown.map(r => (
                  <motion.div
                    key={r.id}
                    layout
                    exit={{ opacity: 0, scale: 0.92, transition: { duration: 0.18 } }}
                    className="shrink-0"
                  >
                    <ContinueCard
                      item={r}
                      onCleared={() => { setClearedResume(s => new Set(s).add(r.id)); router.refresh() }}
                    />
                  </motion.div>
                ))}
              </AnimatePresence>
            </Row>
          </section>
        )}


        {showRows && listening.length > 0 && (
          <section>
            <SectionHeader title="Continue listening" />
            <Row>{listening.map(b => <ListenCard key={b.id} book={b} />)}</Row>
          </section>
        )}

        {showRows && readingNow.length > 0 && (
          <section>
            <SectionHeader title="Continue reading" />
            <Row>{readingNow.map(b => <BookCard key={b.id} book={b} className="w-[150px] shrink-0 md:w-[178px]" />)}</Row>
          </section>
        )}

        {showRows && recentlyAdded.length > 0 && (
          <section>
            <SectionHeader title="Recently added" />
            <Row>{recentlyAdded.map(t => <PosterCard key={t.id} title={t} showAddedDays />)}</Row>
          </section>
        )}

        {showRows && shelf.length > 0 && (
          <section>
            <SectionHeader
              title="Audiobooks"
              action={<Link href="/media/audiobooks" aria-label="See all audiobooks" className="-my-2 py-2 text-[13.5px] font-semibold text-white/60 transition-colors hover:text-white">See all</Link>}
            />
            <Row>{shelf.map(b => <AudiobookCard key={b.id} book={b} className="w-[150px] shrink-0 md:w-[178px]" />)}</Row>
          </section>
        )}

        {showRows && collections.length > 0 && (
          <section>
            <SectionHeader title="Collections" />
            <Row>{collections.slice(0, 18).map(c => <CollectionCard key={c.id} collection={c} />)}</Row>
          </section>
        )}

        {showRows && watchlistTitles.length > 0 && (
          <section>
            <SectionHeader title="Your watchlist" />
            <Row>{watchlistTitles.map(t => <PosterCard key={t.id} title={t} />)}</Row>
          </section>
        )}

        {showRows && recs.titles.length > 0 && (
          <section>
            <SectionHeader title={`More ${recs.topGenre ?? 'picks'} for you`} />
            <Row>{recs.titles.map(t => <PosterCard key={t.id} title={t} />)}</Row>
          </section>
        )}

        <LibrarySection lib={lib} title={showRows ? 'Your library' : 'Movies & shows'} heading="h2" />
      </div>
    </div>
  )
}
