import { FeatureScreenshot } from '@/components/feature-screenshot'
import { useState } from 'react'
import { MarketingHeader } from '@/components/marketing-header'
import { GeometricBackdrop } from '@/components/blocks/shape-landing-hero'
import { Footer7 } from '@/components/blocks/footer-7'
import { footerConfig } from '@/components/blocks/footer-config'
import { Button } from '@/components/ui/button'
import { changelog, type ChangelogItemType } from '@/constants/changelog'

const typeConfig: Record<ChangelogItemType, { tag: string; section: string; className: string }> = {
  changed:  { tag: 'Changed', section: 'Plan changes', className: 'bg-muted text-muted-foreground' },
  new:      { tag: 'New',      section: 'New features', className: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' },
  improved: { tag: 'Improved', section: 'Improvements', className: 'bg-violet-500/10 text-violet-600 dark:text-violet-400' },
  fixed:    { tag: 'Fixed',    section: 'Fixes',        className: 'bg-amber-500/10 text-amber-600 dark:text-amber-400' },
}

const sectionOrder: ChangelogItemType[] = ['changed', 'new', 'improved', 'fixed']
const filterOptions: Array<{ value: ChangelogItemType | 'all'; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'changed', label: 'Changed' },
  { value: 'new', label: 'New' },
  { value: 'improved', label: 'Improved' },
  { value: 'fixed', label: 'Fixed' },
]
const PAGE_SIZE = 5

export default function Changelog() {
  const [filter, setFilter] = useState<ChangelogItemType | 'all'>('all')
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)

  const filtered = changelog
    .map(release => ({
      ...release,
      items: filter === 'all' ? release.items : release.items.filter(item => item.type === filter),
    }))
    .filter(release => release.items.length > 0)

  const visible = filtered.slice(0, visibleCount)
  const latestVersion = changelog[0]?.version

  return (
    <div className="min-h-screen bg-background">
      <MarketingHeader />

      {/* Title band: the landing page's backdrop, full bleed */}
      <section className="relative overflow-hidden bg-background noise-overlay">
        <GeometricBackdrop />
        <div className="relative z-10 max-w-6xl mx-auto px-6 pt-12 pb-12 sm:pt-16 sm:pb-14">
          <p className="text-xs font-semibold uppercase tracking-widest text-amber-500 mb-2">Changelog</p>
          <h1 className="font-display text-4xl font-bold tracking-tight">Release Notes</h1>
          <p className="mt-3 text-muted-foreground">Everything new, improved, and fixed in FreeTradeJournal.</p>
        </div>
      </section>

      <div className="max-w-6xl mx-auto px-6 py-10 sm:py-12">

        <div className="flex flex-wrap items-center gap-2 mb-12">
          {filterOptions.map(option => (
            <button
              key={option.value}
              type="button"
              aria-pressed={filter === option.value}
              onClick={() => {
                setFilter(option.value)
                setVisibleCount(PAGE_SIZE)
              }}
              className={`rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                filter === option.value
                  ? 'bg-foreground text-background'
                  : 'border border-border text-muted-foreground hover:text-foreground'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>

        <div className="space-y-14">
          {visible.map((release, releaseIndex) => {
            const typesInRelease = sectionOrder.filter(type => release.items.some(item => item.type === type))
            return (
              <div key={release.version} className="lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-x-12">
                <div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                  <time dateTime={release.date}>
                    {new Date(release.date).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}
                  </time>
                  <span>v{release.version}</span>
                  {release.version === latestVersion && (
                    <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30">
                      Latest
                    </span>
                  )}
                </div>

                <div className="mt-2.5 flex items-center gap-1.5">
                  {typesInRelease.map(type => (
                    <span
                      key={type}
                      className={`text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded ${typeConfig[type].className}`}
                    >
                      {typeConfig[type].tag}
                    </span>
                  ))}
                </div>

                </div>

                <div className="max-w-2xl">
                <h2 className="mt-2.5 lg:mt-0 text-xl font-bold text-foreground">{release.summary}</h2>

                <div className="mt-6 space-y-8">
                  {sectionOrder.map(type => {
                    const items = release.items.filter(item => item.type === type)
                    if (items.length === 0) return null
                    return (
                      <div key={type}>
                        <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground mb-3">
                          {typeConfig[type].section}
                        </h3>
                        <ul className="list-disc pl-5 marker:text-muted-foreground/60 space-y-4">
                          {items.map((item, i) => (
                            <li key={i}>
                              <p className="text-base font-medium text-foreground">{item.text}</p>
                              {item.highlight && item.description && (
                                <p className="mt-1 text-base text-muted-foreground leading-relaxed">{item.description}</p>
                              )}
                              {item.highlight && item.image && (
                                <FeatureScreenshot
                                  src={item.image.src} darkSrc={item.image.darkSrc}
                                  alt={item.image.alt}
                                  className="mt-3 rounded-lg border border-border/60"
                                />
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )
                  })}
                </div>

                </div>

                {releaseIndex < visible.length - 1 && <div className="border-t border-border mt-12 lg:col-span-2" />}
              </div>
            )
          })}
        </div>

        {filtered.length > visibleCount && (
          <div className="mt-14 flex justify-center">
            <Button variant="outline" onClick={() => setVisibleCount(count => count + PAGE_SIZE)}>
              Load more
            </Button>
          </div>
        )}
      </div>

      <Footer7 {...footerConfig} />
    </div>
  )
}
