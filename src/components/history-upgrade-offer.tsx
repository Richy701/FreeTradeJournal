import { useAuth } from '@/contexts/auth-context';
import { useDemoData } from '@/hooks/use-demo-data';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import type { PricingPlan } from '@/types/subscription';

const RANGE_NAMES: Record<string, string> = {
  '90d': 'Review your last 90 days',
  ytd: 'Review your year to date',
  all: 'Review your full trading history',
};

interface HistoryUpgradeOfferProps {
  range: string | null;
  plan: PricingPlan;
  loading: boolean;
  disabled: boolean;
  billingRecovery: boolean;
  onUpgrade: () => void;
}

export function HistoryUpgradeOffer({ range, plan, loading, disabled, billingRecovery, onUpgrade }: HistoryUpgradeOfferProps) {
  const { user, isDemo } = useAuth();
  const { getAnalyticsTrades } = useDemoData();
  const hiddenCount = user && !isDemo ? getAnalyticsTrades().hiddenCount : 0;
  const yearly = plan.interval === 'yearly';
  const rangeName = range && ['90d', 'ytd', 'all'].includes(range) ? RANGE_NAMES[range] : RANGE_NAMES.all;

  return (
    <section aria-label="Unlock full-history analytics" className="max-w-2xl rounded-xl border border-border bg-card p-5 text-card-foreground sm:p-6">
      <h2 className="text-lg font-semibold tracking-tight">{rangeName}</h2>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        {hiddenCount > 0
          ? `${hiddenCount.toLocaleString()} older ${hiddenCount === 1 ? 'trade is' : 'trades are'} excluded from your free analytics in the selected account view. Pro includes them in your charts and statistics.`
          : 'Pro unlocks 90-day, year-to-date and all-time analytics, so you can compare your performance over a longer period.'}
      </p>
      <div className="mt-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        {billingRecovery ? <p className="text-sm text-muted-foreground">Restore access through your existing subscription.</p> : <div>
          <p className="text-xl font-semibold">${plan.price.toFixed(2)}<span className="text-sm font-normal text-muted-foreground"> / {yearly ? 'year' : 'month'}</span></p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">USD · Charged today · Renews {yearly ? 'yearly' : 'monthly'} until cancelled</p>
        </div>}
        <Button disabled={disabled || loading} onClick={onUpgrade} className="w-full shrink-0 sm:w-auto">
          {loading && <Spinner className="mr-2" />}
          {loading ? 'Opening…' : billingRecovery ? 'Manage billing' : 'Unlock full history'}
        </Button>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">{billingRecovery ? 'Manage your existing subscription to restore access.' : 'Includes all Pro features. Cancel anytime in Settings.'}</p>
    </section>
  );
}
