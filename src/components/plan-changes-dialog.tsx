import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/auth-context';
import { useProStatus } from '@/contexts/pro-context';
import { trackEvent } from '@/lib/analytics';
import { isPlanChangesAudience, isPlanChangesPending, markPlanChangesSeen } from '@/lib/plan-changes-announcement';

export function PlanChangesDialog() {
  const { user, isDemo } = useAuth();
  const { isPro, isLoading } = useProStatus();
  const preview = import.meta.env.DEV && new URLSearchParams(window.location.search).get('planchanges') === 'preview';
  const eligible = !isLoading && isPlanChangesAudience({
    uid: user?.uid, isDemo, isPayingPro: isPro,
    accountCreatedAt: user?.metadata?.creationTime ? Date.parse(user.metadata.creationTime) : null,
  });
  if (!preview && !eligible) return null;
  return <AIPlanNotice key={user?.uid ?? 'preview'} uid={user?.uid} preview={preview} />;
}

function AIPlanNotice({ uid, preview }: { uid?: string; preview: boolean }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [triggered, setTriggered] = useState(false);
  const [pending] = useState(() => preview || isPlanChangesPending(uid));

  useEffect(() => {
    if (!pending || triggered) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      // Don't stack on What's New, onboarding, or a trade the user is editing.
      if (document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')) {
        clearTimeout(timer);
        timer = undefined;
        return;
      }
      if (timer) return;
      timer = setTimeout(() => {
        if (!preview) {
          markPlanChangesSeen(uid);
          trackEvent('ai_plan_change_shown');
        }
        setTriggered(true);
        setOpen(true);
      }, preview ? 200 : 1400);
    };
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state'] });
    schedule();
    return () => { clearTimeout(timer); observer.disconnect(); };
  }, [pending, triggered, preview, uid]);

  const dismiss = (next: boolean) => {
    if (!next && !preview) trackEvent('ai_plan_change_dismissed');
    setOpen(next);
  };

  return (
    <Dialog open={open} onOpenChange={dismiss}>
      <DialogContent className="max-w-xl gap-0 p-6 sm:p-8">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Plan change · 10 December</p>
        <DialogTitle className="mt-3 pr-5 text-2xl">We’ve reduced the free AI allowance</DialogTitle>
        <DialogDescription className="mt-3 text-sm leading-relaxed">
          The five monthly AI requests and free automatic tips have been replaced by one free personalised trading review per account.
        </DialogDescription>
        <div className="mt-4 space-y-3 text-sm leading-relaxed">
          <p>Running AI has ongoing costs. We’re making ongoing coaching part of Pro to help keep FreeTradeJournal sustainable. We know this gives free accounts less than before, and we’re sorry we didn’t explain it before the change went live.</p>
          <p><strong>Your free review is yours to keep.</strong> You can keep reading it after you use it. It does not refill each day or month. Further reviews, coach chat and automatic AI tips require Pro.</p>
          <p className="text-muted-foreground">Your logged trades are unaffected. The rest of your free plan keeps its existing limits. Existing Pro and lifetime memberships keep their AI access.</p>
        </div>
        <div className="mt-5 flex flex-col gap-2 sm:flex-row">
          <Button onClick={() => dismiss(false)}>Got it</Button>
          <Button variant="outline" onClick={() => {
            if (!preview) trackEvent('pricing_cta_clicked', { plan: 'pro', source: 'ai_plan_change_notice' });
            setOpen(false);
            navigate('/pricing');
          }}>View Pro plans</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
