'use client'

import { useScrolled } from '@/lib/useScrolled'
import { AppSwitch } from './AppSwitch'

/**
 * The slim top bar both apps use on phones: the app menu on the left, the app's own
 * controls (children) on the right. It stays put; it is clear at the top of a page and
 * turns to glass once content scrolls under it. Its height is `--topbar` (globals.css),
 * which includes the iPhone's status bar area. In-page overlays stay below its z-[35].
 */
export function PhoneTopBar({ current, children }: { current: 'air' | 'media'; children?: React.ReactNode }) {
  const scrolled = useScrolled(8)
  return (
    <div
      className={`sticky top-0 z-[35] flex h-[var(--topbar)] items-center gap-0.5 border-b px-2 pt-[env(safe-area-inset-top)] transition-colors duration-300 md:hidden ${
        scrolled ? 'border-white/10 bg-black/55 backdrop-blur-xl backdrop-saturate-150' : 'border-transparent'
      }`}
    >
      <AppSwitch current={current} layout="menu" className="mr-auto" />
      {children}
    </div>
  )
}
