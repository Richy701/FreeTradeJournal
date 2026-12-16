import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Brain } from '@phosphor-icons/react'
import { analysisRequest, AnalysisSection, parseAnalysis } from '@/components/ai-analysis'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { PRICING_PLANS } from '@/constants/pricing'
import { useAccounts } from '@/contexts/account-context'
import { useProStatus } from '@/contexts/pro-context'
import { useSettings } from '@/contexts/settings-context'
import { useDemoData } from '@/hooks/use-demo-data'
import { useStreamingAI } from '@/hooks/use-streaming-ai'
import { trackEvent } from '@/lib/analytics'

const monthly = PRICING_PLANS.find(plan => plan.interval === 'monthly')!
const source = 'dashboard_coach'

export default function DashboardReview() {
  const { freeAiQuota, hasAIAnalysisAccess, updateFreeAiQuota } = useProStatus()
  const { getCurrencySymbol } = useSettings()
  const { activeAccount, isAllAccounts, allAccountsCurrency } = useAccounts()
  const { getTrades } = useDemoData()
  const { startStream, meta, abort, isStreaming } = useStreamingAI()
  const [failed, setFailed] = useState(false)
  const pending = useRef(false)
  const card = useRef<HTMLDivElement>(null)
  const scope = isAllAccounts ? 'all-' + allAccountsCurrency : activeAccount?.id ?? ''
  const review = freeAiQuota?.review
  const saved = review?.saved
  const trades = getTrades()
  const count = trades.length
  const stage = saved ? 'saved' : !hasAIAnalysisAccess ? 'waiting' : count < 3 ? 'progress' : 'ready'

  useEffect(() => () => abort(), [abort])
  useEffect(() => {
    if (meta?.freeUsage?.review?.saved) {
      updateFreeAiQuota(meta.freeUsage)
      trackEvent('ai_analysis_succeeded', { source, period: 'all' })
    }
  }, [meta, updateFreeAiQuota])

  useEffect(() => {
    if (!card.current || stage === 'waiting' || !('IntersectionObserver' in window)) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.intersectionRatio >= 0.5)) {
        trackEvent('dashboard_review_viewed', { stage })
        observer.disconnect()
      }
    }, { threshold: 0.5 })
    observer.observe(card.current)
    return () => observer.disconnect()
  }, [stage])

  async function generate() {
    if (pending.current || stage !== 'ready') return
    pending.current = true
    setFailed(false)
    trackEvent('ai_analysis_started', { source, period: 'all' })
    try {
      let completed = false
      await startStream('analysis', analysisRequest(trades, 'all', scope, getCurrencySymbol(), false), () => { completed = true })
      if (!completed) setFailed(true)
    } catch {
      trackEvent('ai_analysis_error', { source })
      setFailed(true)
    } finally {
      pending.current = false
    }
  }

  const matching = saved && saved.scopeId === scope
  const sections = matching ? parseAnalysis(saved.analysis) : []
  const remaining = 3 - count
  return (
    <Card ref={card} className="space-y-4 p-5 sm:p-6">
      <h2 className="flex items-center gap-2 text-base font-semibold"><Brain className="size-5 text-primary" />Coach FTJ</h2>
      {saved ? (
        <>
          {matching ? (
            <div className="space-y-3 break-words">
              <p className="text-xs text-muted-foreground">Saved review · {saved.tradeCount} trades · {new Date(saved.timestamp).toLocaleDateString()}</p>
              {sections.length ? <AnalysisSection section={sections[0]} report /> : <p className="whitespace-pre-wrap text-sm">{saved.analysis}</p>}
              {sections.length > 1 && (
                <details className="space-y-4">
                  <summary className="cursor-pointer text-sm font-medium">Full review</summary>
                  {sections.slice(1).map((section, i) => <AnalysisSection key={i} section={section} report />)}
                </details>
              )}
            </div>
          ) : <p className="text-sm">Your free review is saved in another account view. Switch back to that view to read it.</p>}
          <div className="flex flex-col gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="font-medium">Keep working with Coach FTJ</h3>
              <p className="text-sm text-muted-foreground">Get more reviews, coaching chat and automatic tips for ${monthly.price.toFixed(2)} USD/month. Cancel anytime.</p>
            </div>
            <Button asChild className="shrink-0">
              <Link to="/pricing?plan=monthly" onClick={() => trackEvent('free_review_upgrade_clicked', { source })}>View Pro plans</Link>
            </Button>
          </div>
        </>
      ) : isStreaming ? <p role="status">Reviewing your trades…</p> : stage === 'waiting' ? (
        <p role="status" className="text-sm text-muted-foreground">{review ? 'Your review is unavailable in this view. Refresh to check again.' : 'Checking your free review…'}</p>
      ) : (
        <>
          <div className="space-y-1">
            <h3 className="text-xl font-semibold tracking-tight">{remaining > 0 ? 'Log ' + remaining + (count ? ' more' : '') + (remaining === 1 ? ' trade' : ' trades') + ' for your free review' : 'Get your free trading review'}</h3>
            <p className="text-sm text-muted-foreground">See patterns in your trades, what went well and one habit to work on next.</p>
          </div>
          {remaining > 0 ? (
            <div className="space-y-2">
              <Progress value={count / 3 * 100} aria-label="Trades towards your free review" />
              <p className="text-xs text-muted-foreground">{count} of 3 trades logged in this view</p>
            </div>
          ) : (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-muted-foreground">Uses your {count > 50 ? '50 most recent' : count} trades in this view. One free review per account, saved for you.</p>
              <Button className="shrink-0" onClick={generate}>Get my free review</Button>
            </div>
          )}
          {failed && <p role="alert" className="text-sm">We couldn’t load your review. Refresh to check for a saved copy before trying again.</p>}
        </>
      )}
    </Card>
  )
}
