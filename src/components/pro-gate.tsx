import { useEffect, type ReactNode } from 'react';
import { trackGateHit, type ActivityGate } from '@/lib/track-activity';
import { Link } from 'react-router-dom';
import { Lock, Sparkle } from '@phosphor-icons/react';
import { useProStatus } from '@/contexts/pro-context';
import { useAuth } from '@/contexts/auth-context';
import { trackEvent } from '@/lib/analytics';

interface ProGateProps {
  children: ReactNode;
  featureName: string;
  featureDescription?: string;
  /** A result already generated using an authorised AI run stays readable. */
  completedAIResult?: boolean;
}

const FEATURE_DESCRIPTIONS: Record<string, string> = {
  'Coach FTJ': 'Get personalised coaching tips based on your actual trade history.',
  'AI Trade Analysis': 'Spot patterns in your wins and losses with AI-powered pattern detection.',
  'AI Trade Review': 'Get entry/exit quality scores and improvement suggestions on every trade.',
  'AI Journal Prompts': 'Reflect deeper with prompts generated from your recent trading behaviour.',
  'AI Strategy Tagger': 'Auto-classify trades by strategy so you know what\'s actually working.',
  'AI Risk Alerts': 'Catch revenge trading, loss streaks, and overexposure before they hurt.',
  'AI Goal Coach': 'Turn your trading goals into an actionable improvement plan.',
  'PDF Report': 'Export a professional performance report to share or review offline.',
  'Theme Studio': 'Design your own full theme — separate dark-mode colors, custom surfaces, and corner style.',
};

const WALL_GATES: Record<string, ActivityGate> = {
  'PDF Trade Reports': 'pdf',
  'Theme Studio': 'theme_studio',
  'Success Rate Dashboard': 'prop_panel',
  'Charts & Analytics': 'prop_panel',
};

const isAIFeature = (name: string) => name.startsWith('AI ') || name === 'Coach FTJ';

export function ProGate({ children, featureName, featureDescription, completedAIResult = false }: ProGateProps) {
  const { isPro, isLoading, hasAIAnalysisAccess } = useProStatus();
  const { isDemo } = useAuth();

  // Coaching is an entitlement, not a replenishing free allowance.
  const canSample = featureName === 'AI Trade Analysis' && hasAIAnalysisAccess;
  const keepResultVisible = completedAIResult && isAIFeature(featureName);
  const showsWall = !isLoading && !isPro && !canSample && !keepResultVisible;
  useEffect(() => {
    if (showsWall) {
      trackEvent('pro_gate_shown', { feature: featureName });
      // Client-only walls are reported server-side; denied AI requests are
      // also recorded by the Cloud Function.
      const gate = WALL_GATES[featureName];
      if (gate) trackGateHit(gate, { feature: featureName });
    }
  }, [showsWall, featureName]);

  if (isLoading) {
    return null;
  }

  // Demo showcases AI features working with sample data, so don't wall them.
  // Non-AI Pro features stay gated so the demo still shows the free experience.
  if (isDemo && isAIFeature(featureName)) {
    return <>{children}</>;
  }

  if (isPro || canSample) {
    return <>{children}</>;
  }

  if (keepResultVisible) return <>{children}</>;

  const description = featureDescription ?? FEATURE_DESCRIPTIONS[featureName] ?? 'Unlock AI coaching, trade analysis & smart risk alerts.';

  return (
    <div className="relative">
      {isAIFeature(featureName) ? <div className="min-h-64" /> : (
        <div className="pointer-events-none select-none blur-[2px] opacity-60">{children}</div>
      )}
      <div className="absolute inset-0 flex flex-col items-center justify-center bg-background/70 backdrop-blur-[2px] rounded-lg">
        <div className="flex flex-col items-center gap-3 text-center p-6 max-w-xs">
          <div className="p-3 rounded-full bg-amber-500/10 border border-amber-500/20">
            <Lock className="h-5 w-5 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="space-y-1.5">
            <p className="text-sm font-semibold">{featureName} — Pro</p>
            <p className="text-xs text-muted-foreground leading-relaxed">{description}</p>
          </div>
          <Link
            to="/pricing"
            onClick={() => trackEvent('pro_gate_cta_clicked', { feature: featureName })}
            className="mt-1 inline-flex items-center gap-1.5 bg-amber-500 hover:bg-amber-400 text-black text-xs font-semibold px-4 py-2 rounded-lg transition-colors duration-150 shadow-sm"
          >
            <Sparkle className="h-3.5 w-3.5" />
            View Pro Plans
          </Link>
          <p className="text-[10px] text-muted-foreground">From $12.99/mo · Cancel anytime</p>
        </div>
      </div>
    </div>
  );
}
