/** Client-safe media types shared by the SSR mappers (lib/jellyfinServer.ts) and the UI. */

export interface ReelTitle {
  id: string
  title: string
  year?: number
  type: 'movie' | 'tv'
  genres: string[]
  /** Movies only: runtime in minutes. */
  runtime?: number
  /** TV only. */
  seasons?: number
  episodes?: number
  /** Community rating, 0–10 (Jellyfin CommunityRating). */
  imdb?: number
  /** Critics score, 0–100 (Jellyfin CriticRating). */
  rt?: number
  /** Content certificate (Jellyfin OfficialRating). */
  cert?: string
  /** 0–360, drives all gradient artwork. */
  hue: number
  /** Days since added to the library (calendar days). */
  added?: number
  /** Epoch ms when added — precise recency ordering (`added` is the rounded day count). */
  addedAt?: number
  /** Watch progress 0–1 (from Jellyfin UserData; client overlay may refine). */
  progress: number
  /** Server seed — true if Jellyfin marks it Played. */
  watched: boolean
  /** Server seed — true if Jellyfin marks it a favorite. */
  favorite: boolean
  badge?: string
  posterUrl?: string
  backdropUrl?: string
  posterColor: string
  backdropColor: string
  synopsis?: string
  /** Short one-liner shown above the synopsis (Jellyfin Taglines[0]). */
  tagline?: string
  /** Free-form tags (Jellyfin Tags). */
  tags?: string[]
  /** Every director plus the top-billed cast — lets Search find titles by person. */
  people?: ReelCredit[]
}

/** A compact credit on a title (who, and whether they directed it). */
export interface ReelCredit {
  /** Jellyfin person id — links to /media/person/[id]. */
  id: string
  name: string
  /** True for a directing credit; absent for an acting credit. */
  director?: true
  /** Small headshot (Jellyfin Primary image), when the person has one. */
  imageUrl?: string
}

/** A Continue-watching entry (movie in progress, or a show's next/in-progress episode). */
export interface ContinueItem {
  id: string
  href: string
  title: string
  /** Secondary line — e.g. "S2 · E5 · Episode title" for episodes. */
  subtitle?: string
  /** Badge over the art — time/progress remaining. */
  sub?: string
  progress: number
  hue: number
  posterUrl?: string
  backdropUrl?: string
  backdropColor: string
}

/** File technical details for the detail page. */
export interface FileInfo {
  resolution?: string
  videoCodec?: string
  audio?: string
  container?: string
  size?: string
  path?: string
}

/** A single selectable audio track within a media version. */
export interface AudioTrack {
  /** Stream index within the source's MediaStreams (the Jellyfin AudioStreamIndex). */
  index: number
  label: string
  language?: string
  codec?: string
  channels?: string
  isDefault: boolean
}

/** A single selectable subtitle track within a media version. */
export interface SubtitleTrack {
  /** Stream index within the source's MediaStreams (the Jellyfin SubtitleStreamIndex). */
  index: number
  label: string
  language?: string
  codec?: string
  isDefault: boolean
  isForced: boolean
  isExternal: boolean
  /** Text subtitles (SRT/ASS/VTT) can be delivered as a sidecar <track>; image subs must burn in. */
  isText: boolean
}

/** One playable version of a title (a Jellyfin MediaSource) with its tracks. */
export interface MediaVersion {
  /** MediaSourceId — passed to playback as `mediaSourceId`. */
  id: string
  /** Version label (MediaSource.Name, else container/resolution). */
  name: string
  resolution?: string
  videoCodec?: string
  container?: string
  size?: string
  path?: string
  audio: AudioTrack[]
  subtitles: SubtitleTrack[]
  defaultAudioIndex?: number
  defaultSubtitleIndex?: number
}

/** All playable versions of a title (drives the detail-page pickers + player). */
export interface MediaInfo {
  versions: MediaVersion[]
}

export interface ReelCastMember {
  id: string
  name: string
  role?: string
  isDirector?: boolean
  hue: number
  imageUrl?: string
}

/** A single episode a person appears in (linkable to the episode detail). */
export interface ReelPersonEpisode {
  id: string
  name: string
  seriesId: string
  seriesName: string
  seasonId: string
  seasonIndex: number
  episodeIndex: number
  year?: number
  imageUrl?: string
  hue: number
}

/** A person (cast/crew) plus the library titles + episodes they appear in. */
export interface ReelPerson {
  id: string
  name: string
  overview?: string
  imageUrl?: string
  hue: number
  filmography: ReelTitle[]
  episodes: ReelPersonEpisode[]
}

export interface ReelEpisode {
  id: string
  name: string
  index: number
  overview?: string
  runtime?: number
  hue: number
  /** Episode thumbnail (Jellyfin Primary image). */
  imageUrl?: string
  /** Server seed — Jellyfin UserData.Played. */
  played?: boolean
  /** Resume progress 0–1 (Jellyfin UserData). */
  progress?: number
}

export interface ReelSeasonInfo {
  id: string
  name: string
  index: number
  episodeCount: number
  year?: number
  hue: number
  /** Season poster (Jellyfin Primary image). */
  posterUrl?: string
  episodes: ReelEpisode[]
}

/** A Jellyfin collection (BoxSet) — franchise or user-made — with its member title ids. */
export interface CollectionSummary {
  id: string
  name: string
  hue: number
  tagline?: string
  itemIds: string[]
  /** Collection's own artwork for the detail hero (the members supply a montage fallback). */
  backdropUrl?: string
  posterUrl?: string
  /** Collection logo (e.g. a studio/franchise wordmark) overlaid on the hero when present. */
  logoUrl?: string
  /** High-res member artwork for the hero montage (when the collection has no backdrop). */
  montageUrls?: string[]
}

/** How the detail page plays a trailer: a local trailer item (through the normal
    player) or a YouTube embed. Exactly one of the two ids is set. */
export interface TrailerInfo {
  /** Jellyfin child-item id of a local trailer file. */
  localItemId?: string
  /** YouTube video id parsed from RemoteTrailers[].Url. */
  youtubeId?: string
  /** Original watch URL — "Open on YouTube" fallback for embed-blocked videos. */
  remoteUrl?: string
  name?: string
}

/** Full detail view model (ReelTitle + cast/seasons/studios). */
export interface ReelDetail extends ReelTitle {
  studios: string[]
  cast: ReelCastMember[]
  createdBy?: string
  directors: string[]
  writers: string[]
  /** TV only: full season/episode structure (ReelTitle.seasons stays the count). */
  seasonList?: ReelSeasonInfo[]
  /** Best available trailer (local preferred over remote); absent → no trailer button. */
  trailer?: TrailerInfo
  /** TV only: Jellyfin's Next Up episode for this series (uncached), when there is one. */
  nextUp?: { seasonId: string; episodeId: string }
}

/** Full detail for a single episode — same shape as a movie (`ReelDetail`) plus the
    series/season context needed for the breadcrumb and "more in this season". */
export interface ReelEpisodeDetail extends ReelDetail {
  seriesId: string
  seriesName: string
  seasonId: string
  seasonName: string
  /** Season number (Jellyfin ParentIndexNumber). */
  seasonIndex: number
  /** Episode number within the season (Jellyfin IndexNumber). */
  episodeIndex: number
}

/** One chapter marker inside an audiobook file (seconds from the start of the book). */
export interface AudiobookChapter {
  index: number
  title: string
  /** The name from the file's chapter marker, present only when `title` is a user override. */
  fileTitle?: string
  start: number
  duration: number
}

/** An audiobook (a Jellyfin AudioBook item — one M4B per book). Times are in seconds. */
export interface Audiobook {
  id: string
  title: string
  author?: string
  narrator?: string
  year?: number
  duration: number
  /** Resume position (Jellyfin UserData.PlaybackPositionTicks). */
  position: number
  finished: boolean
  favorite: boolean
  /** Epoch ms of the last listen — orders "Continue listening". */
  lastPlayedAt?: number
  /** Epoch ms when added to the library. */
  addedAt?: number
  /** 0–360, drives the gradient cover fallback. */
  hue: number
  coverUrl?: string
}

export interface AudiobookDetail extends Audiobook {
  synopsis?: string
  genres: string[]
  chapters: AudiobookChapter[]
  file?: { container?: string; audio?: string; size?: string }
}

/** A resolved video stream for JellyfinPlayer (GET /api/jellyfin/playback). The URL is
    same-origin (/api/jellyfin/stream/…) — the Jellyfin token never reaches the browser. */
export interface PlaybackSource {
  itemId: string
  method: 'direct' | 'hls'
  url: string
  mediaSourceId: string
  playSessionId: string
  positionTicks: number
  runtimeTicks: number
  /** Whether the server is doing work (transcode/remux) vs streaming original bytes. */
  transcoding: boolean
  /** Human label for the UI, e.g. "Direct Play", "Transcoding (audio)", "Remuxing". */
  playMethodLabel: string
  /** Selected audio stream index, echoed back for reporting. */
  audioStreamIndex?: number
  /** Selected (burned-in) subtitle stream index, echoed back for reporting. */
  subtitleStreamIndex?: number
}

/** A resolved audio stream for the persistent audiobook player. */
export interface AudiobookPlayback {
  url: string
  itemId: string
  mediaSourceId: string
  playSessionId: string
  transcoding: boolean
  playMethodLabel: string
}

/** Editable audiobook details. Author/description/narrator/year are written to Jellyfin; chapter
    names are kept by this app (Jellyfin has no chapters for audiobooks to rename). */
export interface AudiobookEdit {
  /** Blank is ignored: a book always keeps an author once it has one. */
  author?: string
  narrator?: string
  year?: number | null
  synopsis?: string
  /** One name per chapter, in order; blank entries keep the file's name. [] resets all. */
  chapterTitles?: string[]
}

/** A readable book (a Jellyfin Book item — a PDF). Reading position is kept by this app. */
export interface Ebook {
  id: string
  title: string
  author?: string
  /** Graded-reader level parsed from a Jellyfin tag like "Level 2". */
  level?: number
  tags: string[]
  addedAt?: number
  /** 0–360, drives the gradient cover fallback. */
  hue: number
  coverUrl?: string
  /** Last page read (1-based) and the page count, once the book has been opened. */
  page?: number
  pages?: number
  finished: boolean
  /** Epoch ms of the last page turn — orders "Continue reading". */
  readAt?: number
  /** Right-to-left page order (vertical Japanese text). */
  rtl?: boolean
  /** Jellyfin AudioBook id of this book's narration (same Author/Title path in the Audiobooks library). */
  audioId?: string
  /** True when line-by-line narration timings have been uploaded for this book. */
  synced?: boolean
}

export interface EbookProgress {
  page: number
  pages: number
  rtl?: boolean
}

/** One spoken line of a book's narration, timed and placed on a page (scripts/sync-narration.py). */
export interface NarrationLine {
  start: number
  end: number
  text: string
  /** 1-based PDF page the line is printed on; 0 when it couldn't be placed (captions only). */
  page: number
  words: { s: number; e: number; w: string }[]
}

/** A printed character's box as fractions (0–1) of the page's width and height. */
export interface NarrationPageChar { ch: string; x: number; y: number; w: number; h: number }

export interface NarrationSync {
  v: 1
  duration: number
  pages: number
  lines: NarrationLine[]
  /** OCR'd body-text positions by 1-based page, for books whose text is drawn rather than
      typed — lets the reader highlight printed words where the PDF has no text layer. */
  pageChars?: Record<string, NarrationPageChar[]>
}

/** Compact global-search index (GET /api/media/search-index) — loaded when the search
    modal opens instead of being serialised into every page. Gradients are derived
    client-side from `hue`. */
export interface SearchIndex {
  titles: { id: string; title: string; year?: number; type: 'movie' | 'tv'; genres: string[]; hue: number; posterUrl?: string }[]
  collections: { id: string; name: string; hue: number; count: number }[]
  audiobooks: { id: string; title: string; author?: string; narrator?: string; hue: number; coverUrl?: string }[]
  ebooks: { id: string; title: string; author?: string; level?: number; hue: number; coverUrl?: string }[]
  /** Everyone credited on a title (directors + top-billed cast). `directed` / `acted`
      are indexes into `titles`, so a name search can also surface their titles. */
  people: SearchPerson[]
}

export interface SearchPerson {
  id: string
  name: string
  /** Small headshot (proxied Jellyfin Primary image), when the person has one. */
  imageUrl?: string
  directed: number[]
  acted: number[]
}
