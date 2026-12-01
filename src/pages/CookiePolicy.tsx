import { MarketingHeader } from '@/components/marketing-header';
import { openCookieSettings } from '@/lib/cookie-consent';
import { Footer7 } from '@/components/blocks/footer-7';
import { footerConfig } from '@/components/blocks/footer-config';
import { ReadingPage, ReadingSection } from '@/components/reading-page';
import { Link } from 'react-router-dom';
import { FeedbackLink } from '@/components/feedback-link';

export default function CookiePolicy() {
  return (
    <div className="min-h-screen bg-background">
      <MarketingHeader />

      <ReadingPage
        header={
          <>
            <p className="text-xs font-semibold uppercase tracking-widest text-amber-500 mb-2">Legal</p>
            <h1 className="font-display text-4xl font-bold tracking-tight">Cookie Policy</h1>
            <p className="mt-3 text-muted-foreground">Last updated: July 15, 2026</p>
          </>
        }
      >

          <ReadingSection title="What Are Cookies">
            <p>Cookies are small text files stored on your device when you visit a website. FreeTradeJournal uses cookies and similar technologies (such as browser storage) to keep you signed in, remember your preferences, and understand how the app is used.</p>
          </ReadingSection>

          <ReadingSection title="Cookies We Use">
            <div className="mt-2 rounded-lg border border-border overflow-hidden">
              <table className="w-full text-sm [overflow-wrap:break-word]">
                <thead>
                  <tr className="border-b border-border bg-muted/40">
                    <th className="text-left px-3 py-3 sm:px-4 font-semibold text-foreground">Type</th>
                    <th className="text-left px-3 py-3 sm:px-4 font-semibold text-foreground">Purpose</th>
                    <th className="hidden sm:table-cell text-left px-3 py-3 sm:px-4 font-semibold text-foreground">Duration</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {[
                    ['Essential',      'Authentication tokens and session management',                                          'Session'],
                    ['Functional',     'Theme preferences, layout settings, and onboarding status',                            'Persistent'],
                    ['Local Storage',  'Trading data, journal entries, goals, and settings (stored on your device); screenshots are stored in your browser’s IndexedDB', 'Persistent'],
                    ['Analytics',      'PostHog and Vercel Analytics — page views, feature usage, and performance (optional, set only with your consent)', 'Up to 1 year'],
                    ['Security',       'Cloudflare — bot management and DDoS protection',                                       'Up to 30 min'],
                    ['Payment',        'Stripe — fraud prevention and payment session management (Pro subscribers)',             'Session'],
                  ].map(([type, purpose, duration]) => (
                    <tr key={type}>
                      <td className="px-3 py-3 sm:px-4 align-top sm:align-middle font-medium text-foreground sm:whitespace-nowrap">
                        {type}
                        <span className="block mt-1 text-xs font-normal text-muted-foreground sm:hidden">{duration}</span>
                      </td>
                      <td className="px-3 py-3 sm:px-4">{purpose}</td>
                      <td className="hidden sm:table-cell px-3 py-3 sm:px-4 whitespace-nowrap">{duration}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </ReadingSection>

          <ReadingSection title="Essential Cookies">
            <p>These are required for FreeTradeJournal to function. They handle authentication, session persistence, and security. <strong className="text-foreground">These cannot be disabled</strong> without losing access to core features like signing in and saving your data.</p>
          </ReadingSection>

          <ReadingSection title="Functional Storage">
            <p>FreeTradeJournal is a <strong className="text-foreground">local-first</strong> application. Your trading data, journal entries, goals, and settings are stored in your browser's local storage. This data:</p>
            <ul className="mt-3 space-y-1 pl-4 list-disc">
              <li>Never leaves your device unless you use cloud sync or AI features</li>
              <li>Remains available offline</li>
              <li>Is scoped to your user account</li>
              <li>Can be exported or deleted at any time via Settings</li>
            </ul>
          </ReadingSection>

          <ReadingSection title="Analytics">
            <p>We use PostHog and Vercel Analytics to understand how the app is used, which features are popular, and where we can improve. Analytics cookies are <strong className="text-foreground">optional</strong> and only set if you accept them in the consent banner:</p>
            <ul className="mt-3 space-y-1 pl-4 list-disc">
              <li>If you accept, usage data is linked to your account (user ID and email) so we can understand how features are used</li>
              <li>If you decline, tracking is limited to your current session — nothing is stored on your device or linked to your account</li>
              <li>Analytics data is used solely for product improvement and never shared with third parties for marketing</li>
            </ul>
          </ReadingSection>

          <ReadingSection title="Third-Party Cookies">
            <p className="mb-3">The following services may set cookies when you use FreeTradeJournal:</p>
            <dl className="space-y-2">
              {[
                ['Firebase / Google', 'Authentication and session management'],
                ['PostHog', 'Usage analytics and error tracking (only with your consent)'],
                ['Vercel Analytics', 'Anonymous performance analytics'],
                ['Cloudflare', 'Bot management and DDoS protection'],
                ['Stripe', 'Payment processing and fraud prevention (Pro subscribers only)'],
              ].map(([name, desc]) => (
                <div key={name} className="grid grid-cols-[160px_1fr] gap-3">
                  <dt className="font-medium text-foreground">{name}</dt>
                  <dd>{desc}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-3">Each service operates under its own privacy and cookie policies.</p>
          </ReadingSection>

          <ReadingSection title="Managing Cookies">
            <p className="mb-3">You can control cookies through:</p>
            <ul className="space-y-1 pl-4 list-disc">
              <li><strong className="text-foreground">Cookie settings</strong> — accept or decline analytics cookies when you first visit, and change your mind any time: <button type="button" onClick={openCookieSettings} className="text-amber-500 hover:underline">open cookie settings</button></li>
              <li><strong className="text-foreground">Browser settings</strong> — most browsers let you view, manage, and delete cookies</li>
              <li><strong className="text-foreground">App settings</strong> — Settings → Data &amp; Privacy has the same cookie settings, plus export and clear for your local data</li>
            </ul>
            <p className="mt-3"><strong className="text-foreground">Note:</strong> Disabling essential cookies or clearing local storage will sign you out and may result in loss of locally stored trading data. Export your data first.</p>
          </ReadingSection>

          <ReadingSection title="Updates to This Policy">
            <p>We may update this policy to reflect changes in our practices or applicable laws. Changes will be posted on this page with an updated date.</p>
          </ReadingSection>

          <ReadingSection title="Related Policies">
            <ul className="space-y-1 pl-4 list-disc">
              <li><Link to="/privacy" className="text-amber-500 hover:underline">Privacy Policy</Link></li>
              <li><Link to="/terms" className="text-amber-500 hover:underline">Terms and Conditions</Link></li>
            </ul>
          </ReadingSection>

          <ReadingSection title="Contact Us">
            <p>Questions about cookies? Reach us at <strong className="text-foreground">support@freetradejournal.com</strong> or through our <FeedbackLink>feedback form</FeedbackLink>.</p>
          </ReadingSection>

      </ReadingPage>

      <Footer7 {...footerConfig} />
    </div>
  );
}
