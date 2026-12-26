import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/auth-context';
import { trackEvent } from '@/lib/analytics';
import { Button } from '@/components/ui/button';
import { Envelope, SpinnerGap, Check, ArrowCounterClockwise } from '@phosphor-icons/react';
import { toast } from 'sonner';
import { AuthLayout } from '@/components/auth/auth-layout';

const RESEND_COOLDOWN_SECONDS = 60;

export default function VerifyEmail() {
  const { user, logout, refreshUser } = useAuth();
  const navigate = useNavigate();
  // Signup has just sent the first email, and Google refuses a second link within
  // about a minute, so a brand new account starts on the countdown.
  const [resendCooldown, setResendCooldown] = useState(() => {
    const created = Date.parse(user?.metadata?.creationTime ?? '');
    return Date.now() - created < RESEND_COOLDOWN_SECONDS * 1000 ? RESEND_COOLDOWN_SECONDS : 0;
  });
  const [resending, setResending] = useState(false);
  const [verified, setVerified] = useState(false);

  useEffect(() => {
    if (!user) {
      navigate('/login', { replace: true });
      return;
    }
    // Skip when the poll below just detected verification — it shows a brief
    // success state before navigating itself.
    if (user.emailVerified && !verified) {
      navigate('/dashboard', { replace: true });
    }
  }, [user, verified, navigate]);

  // Funnel instrumentation: the verify-email wall is a suspected major
  // drop-off point (Google signups skip it entirely) — track entry and exit.
  useEffect(() => {
    if (user && !user.emailVerified) {
      trackEvent('verify_email_viewed');
    }
    // Only on mount — we want one event per wall encounter, not per user refresh
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Poll for verification every 3 seconds. refreshUser() reloads the live
  // Firebase user AND pushes it into the auth context — navigating on the live
  // object alone left ProtectedRoute reading a stale context snapshot with
  // emailVerified=false, bouncing users back here in an infinite redirect loop.
  useEffect(() => {
    if (!user || user.emailVerified) return;

    const interval = setInterval(async () => {
      try {
        const live = await refreshUser();
        if (live?.emailVerified) {
          setVerified(true);
          trackEvent('verify_email_completed');
          clearInterval(interval);
          setTimeout(() => navigate('/dashboard', { replace: true }), 1500);
        }
      } catch {
        // ignore reload errors
      }
    }, 3000);

    return () => clearInterval(interval);
    // refreshUser is recreated each provider render — including it would reset
    // the interval on every re-render (e.g. each resend-cooldown tick)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, navigate]);

  // Countdown timer for resend cooldown
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setTimeout(() => setResendCooldown(c => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendCooldown]);

  const handleResend = async () => {
    if (!user || resendCooldown > 0 || resending) return;
    setResending(true);
    try {
      const { getFunctions, httpsCallable } = await import('firebase/functions');
      const fns = getFunctions();
      const sendVerification = httpsCallable(fns, 'sendEmailVerificationLink');
      await sendVerification();
      setResendCooldown(RESEND_COOLDOWN_SECONDS);
    } catch (err) {
      const { code, message } = (err ?? {}) as { code?: string; message?: string };
      if (code === 'functions/resource-exhausted' && message) {
        toast.error(message);
        setResendCooldown(RESEND_COOLDOWN_SECONDS);
      } else {
        toast.error('Could not send the verification email. Please try again.');
      }
    } finally {
      setResending(false);
    }
  };

  const handleGoBack = async () => {
    await logout();
    navigate('/signup', { replace: true });
  };

  if (!user) return null;

  return (
    <AuthLayout panelTitle="Your journal is nearly ready." panelSubtitle="Verify your email to access your trading workspace." mobileTitle="One more step" mobileSubtitle="Confirm the email address for your account.">
      <div className="w-full text-center space-y-6">

        {verified ? (
          <>
            <div className="mx-auto w-16 h-16 rounded-full bg-green-500/10 flex items-center justify-center">
              <Check className="h-7 w-7 text-green-500" />
            </div>
            <div>
              <h1 className="text-2xl font-bold">Email verified</h1>
              <p className="text-muted-foreground mt-1 text-sm">Taking you to your journal...</p>
            </div>
          </>
        ) : (
          <>
            <div className="mx-auto w-16 h-16 rounded-full bg-amber-500/10 flex items-center justify-center">
              <Envelope className="h-7 w-7 text-amber-500" />
            </div>

            <div className="space-y-2">
              <h1 className="text-2xl font-bold">Check your inbox</h1>
              <p className="text-muted-foreground text-sm">
                We sent a verification link to{' '}
                <span className="font-medium text-foreground">{user.email}</span>
              </p>
              <p className="text-muted-foreground text-sm">
                Click the link to verify your email and access your journal.
              </p>
            </div>

            <div className="space-y-3">
              <Button
                onClick={handleResend}
                disabled={resendCooldown > 0 || resending}
                variant="outline"
                className="w-full"
              >
                {resending ? (
                  <>
                    <SpinnerGap className="mr-2 h-4 w-4 animate-spin" />
                    Sending...
                  </>
                ) : resendCooldown > 0 ? (
                  `Resend in ${resendCooldown}s`
                ) : (
                  <>
                    <ArrowCounterClockwise className="mr-2 h-4 w-4" />
                    Resend verification email
                  </>
                )}
              </Button>

              <p className="text-xs text-muted-foreground">
                Wrong email?{' '}
                <button
                  onClick={handleGoBack}
                  className="text-amber-500 hover:underline"
                >
                  Go back to sign up
                </button>
              </p>
            </div>
          </>
        )}

      </div>
    </AuthLayout>
  );
}
