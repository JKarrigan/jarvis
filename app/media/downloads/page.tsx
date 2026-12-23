import type { Metadata } from 'next'
import { DownloadsView } from '@/app/_components/media/audiobooks/DownloadsView'

export const metadata: Metadata = { title: 'Downloads' }

// Static on purpose: public/sw.js stores this page and opens it when home is out of reach.
export default function DownloadsPage() {
  return <DownloadsView />
}
