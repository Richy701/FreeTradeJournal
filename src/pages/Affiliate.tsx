import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { SEOMeta } from '@/components/seo-meta';
import { Footer7 } from '@/components/blocks/footer-7';
import { footerConfig } from '@/components/blocks/footer-config';
import { MarketingHeader } from '@/components/marketing-header';
import { HeroGeometric } from '@/components/blocks/shape-landing-hero';
import { FAQSection } from '@/components/blocks/faq-section';
import { ArrowSquareOut, Copy, Check } from '@phosphor-icons/react';
import { trackEvent } from '@/lib/analytics';
import { isBlackFriday } from '@/constants/pricing';

const AFFILIATE_FAQS = [
  {
    question: 'Are these prop firm discount codes legit?',
    answer: 'Yes. Every code on this page is an official affiliate partnership negotiated directly with the prop firm. The discounts are verified and updated regularly. You pay less, and FreeTradeJournal earns a small commission at no extra cost to you.',
  },
  {
    question: 'Which prop firm is best for beginners?',
    answer: 'The5%ers is a great starting point with instant funding options and flexible evaluation programs. FTMO is another solid choice with a well-structured two-step evaluation. Both have clear rules and strong reputations that make them easier to trust while you build consistency.',
  },
  {
    question: 'What is the cheapest prop firm challenge?',
    answer: 'Prices vary by account size and evaluation type. The5%ers offers challenges starting around $39, and Apex frequently runs promotions with 50-80% off. Use the discount codes on this page to save even more on your first challenge.',
  },
  {
    question: 'Can I use FreeTradeJournal to track my prop firm challenge?',
    answer: 'Yes. FreeTradeJournal has a dedicated Prop Firm Dashboard that tracks your evaluation progress, daily loss limits, max drawdown, and payout history. The PropTracker tool also calculates your true net P&L after fees, resets, and payouts across all your accounts.',
  },
  {
    question: 'Do I need a Pro subscription to track prop firm trades?',
    answer: 'No. Trade logging, analytics, the prop firm dashboard, and PropTracker are all free. Pro adds AI-powered trade coaching, automated reviews, cloud sync, and advanced exports starting at $12.99/mo.',
  },
  {
    question: 'What markets do these prop firms support?',
    answer: 'It depends on the firm. FTMO and FundedNext support forex, indices, commodities, stocks, and crypto, and FTMO now has a separate futures product. Apex and Top One Futures focus exclusively on CME futures (ES, NQ, CL, GC). The5%ers covers forex, metals, indices, oil, and crypto, with CME futures through its own futures program. Check each firm\'s page for the full instrument list.',
  },
  {
    question: 'How do prop firm payouts work?',
    answer: 'After passing your evaluation and trading a funded account profitably, you request a payout. Most firms pay via bank transfer, crypto, or Rise. Profit splits range from 70% to 90% depending on the firm and account level. Payout schedules vary from bi-weekly to monthly.',
  },
  {
    question: 'Will more prop firms be added?',
    answer: 'Yes. We are actively negotiating partnerships with additional firms. If there is a specific prop firm you would like to see listed, email support@freetradejournal.com.',
  },
];

type Market = 'Futures' | 'Forex' | 'Forex + Futures' | 'Social Trading' | 'Charting';

interface PropFirm {
  id: string;
  name: string;
  logo: string;
  market: Market;
  blurb: string;
  discount: string;
  code?: string;
  url: string;
  reviewUrl?: string;
  /** Journal guide page for the firm, shown when there is no review. */
  guideUrl?: string;
  /** False for firms we link to without a partnership: no sponsored rel, no commission. */
  affiliate?: boolean;
}

const FIRMS: PropFirm[] = [
  {
    id: 'the5ers',
    name: 'The5%ers',
    logo: '/images/partners/the5ers.svg',
    market: 'Forex',
    blurb: 'Instant funding up to $4M with scaling. Trade forex, metals, and indices with flexible evaluation programs and fast payouts.',
    discount: isBlackFriday()
      ? 'Black Friday: 10% off all programs, plus no activation fee on the $20K and $100K Bootcamp. Ends Nov 30.'
      : '5% off your first challenge',
    code: 'ZBY34',
    url: 'https://www.the5ers.com/?afmc=1buq',
    reviewUrl: '/the5ers-review',
  },
  {
    id: 'ftmo',
    name: 'FTMO',
    logo: '/images/partners/ftmo.png',
    market: 'Forex + Futures',
    blurb: 'Industry-leading prop firm with a two-step evaluation. Trade forex, indices, commodities, stocks, and crypto with up to $200K funding.',
    discount: isBlackFriday() ? 'Black Friday: 30% off the smallest account, 20% off all other sizes. Applied automatically.' : '',
    url: 'https://join.ftmo.com/PYpnfPHLxoLexQHIwIhm',
    reviewUrl: '/ftmo-review',
  },
  {
    id: 'ftmo-futures',
    name: 'FTMO Futures',
    logo: '/images/partners/ftmo.png',
    market: 'Futures',
    blurb: 'FTMO\'s CME futures product. Single-step Growth and Pro evaluations at $50K, $100K and $150K, end-of-day trailing drawdown, and a 90% profit split.',
    discount: isBlackFriday() ? 'Black Friday: 30% off $50K, 20% off $100K, 10% off $150K, first month' : '',
    code: 'PYpnfPHLxoLexQHIwIhm',
    url: 'https://join.ftmo.com/futures/PYpnfPHLxoLexQHIwIhm',
    reviewUrl: '/ftmo-review',
  },
  {
    id: 'fundednext',
    name: 'FundedNext',
    logo: '/images/partners/fundednext.svg',
    market: 'Forex',
    blurb: 'Get funded up to $4M with profit sharing from day one of your challenge. Multiple evaluation models and 90% profit split on funded accounts.',
    discount: '',
    url: 'https://fundednext.com/',
    guideUrl: '/fundednext-trading-journal',
    affiliate: false,
  },
  {
    id: 'top-one-futures',
    name: 'Top One Futures',
    logo: '/images/partners/toponetrader.svg',
    market: 'Futures',
    blurb: 'Futures-focused prop firm with straightforward evaluations and no scaling requirements. Trade CME, CBOT, NYMEX, and COMEX products.',
    discount: '',
    url: 'https://toponefutures.com/?linkId=lp_707970&sourceId=richmond-lamptey&tenantId=toponefutures',
    reviewUrl: '/top-one-futures-review',
  },
  {
    id: 'apex',
    name: 'Apex Trader Funding',
    logo: '/images/partners/apex.webp',
    market: 'Futures',
    blurb: 'One-step evaluation for futures traders. No daily drawdown, trade full-sized contracts, and keep 100% of your first $25K in profits.',
    discount: '',
    url: 'https://apextraderfunding.com/',
    guideUrl: '/apex-trading-journal',
    affiliate: false,
  },
];

const MARKET_STYLES: Record<Market, string> = {
  Forex: 'bg-blue-500/15 text-blue-400 border-blue-500/30',
  Futures: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
  'Forex + Futures': 'bg-purple-500/15 text-purple-400 border-purple-500/30',
  'Social Trading': 'bg-sky-500/15 text-sky-400 border-sky-500/30',
  Charting: 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30',
};

// Trading apps we use and recommend — same card layout as the prop firms,
// rendered in their own section so the firm list stays purely prop firms.
const APPS: PropFirm[] = [
  {
    id: 'tradingview',
    name: 'TradingView',
    logo: '/images/partners/tradingview.png',
    market: 'Charting',
    blurb: 'The charting platform most of our users already trade from. Real-time data across forex, futures, stocks, and crypto, with the best charting tools in the business.',
    discount: '$15 off your first paid plan',
    url: 'https://www.tradingview.com/?aff_id=169113',
  },
  {
    id: 'involio',
    name: 'Involio',
    logo: '/images/partners/involio.png',
    market: 'Social Trading',
    blurb: 'A social trading network where shared track records are verified against real broker data. Follow traders with proven results, share your own, and cut through the fake-guru noise.',
    discount: '',
    url: 'https://invoapp.com/join/richy701',
  },
];

function CopyButton({ code, partner }: { code: string; partner: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(code);
    trackEvent('affiliate_code_copied', { source: 'affiliate_page', partner, code });
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <button
      onClick={handleCopy}
      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-background/80 border border-amber-500/30 text-sm font-mono text-amber-400 hover:bg-amber-500/15 hover:border-amber-500/50 transition-all duration-200 cursor-pointer"
    >
      {copied ? (
        <>
          <Check className="h-3.5 w-3.5 text-emerald-400" />
          <span className="text-emerald-400">Copied</span>
        </>
      ) : (
        <>
          <Copy className="h-3.5 w-3.5" />
          {code}
        </>
      )}
    </button>
  );
}

function FirmRow({ firm }: { firm: PropFirm }) {
  const hasUrl = firm.url !== '';
  const hasDeal = firm.discount || firm.code;

  return (
    <div className="group rounded-2xl border border-border/40 bg-card hover:border-amber-500/25 transition-all duration-300 overflow-hidden">
      <div className="flex flex-col md:flex-row">
        {/* Logo */}
        {/* Partner logos are official white-on-transparent files, so the cell is a dark surface in light mode. */}
        <div className="md:w-52 lg:w-60 shrink-0 flex items-center justify-center p-8 md:p-6 bg-zinc-950 dark:bg-white/[0.04] border-b md:border-b-0 md:border-r border-border/50">
          <img
            src={firm.logo}
            alt={`${firm.name} logo`}
            className="max-h-14 lg:max-h-16 max-w-[160px] object-contain"
          />
        </div>

        {/* Content */}
        <div className="flex-1 p-5 sm:p-6 flex flex-col sm:flex-row gap-5">
          {/* Info */}
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2.5 mb-2">
              <h3 className="text-lg font-bold text-foreground">{firm.name}</h3>
              <Badge className={`${MARKET_STYLES[firm.market]} text-[11px]`}>
                {firm.market}
              </Badge>
            </div>
            <p className="text-sm text-muted-foreground leading-relaxed">
              {firm.blurb}
            </p>
            {firm.reviewUrl && (
              <Link to={firm.reviewUrl} className="text-xs text-amber-500 hover:underline font-medium mt-1.5 inline-block">
                Read full review →
              </Link>
            )}
            {!firm.reviewUrl && firm.guideUrl && (
              <Link to={firm.guideUrl} className="text-xs text-amber-500 hover:underline font-medium mt-1.5 inline-block">
                Journal guide →
              </Link>
            )}
          </div>

          {/* Deal + CTA */}
          <div className="sm:w-52 lg:w-56 shrink-0 flex flex-col gap-3 sm:items-end sm:justify-center">
            {hasDeal && (
              <div className="rounded-xl bg-amber-500/[0.06] border border-amber-500/20 px-4 py-3 w-full">
                {firm.discount && (
                  <p className="text-sm font-semibold text-amber-500 mb-2">{firm.discount}</p>
                )}
                {firm.code && (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground">Code:</span>
                    <CopyButton code={firm.code} partner={firm.id} />
                  </div>
                )}
              </div>
            )}

            {hasUrl ? (
              <a
                href={firm.url}
                target="_blank"
                rel={firm.affiliate === false ? 'noopener noreferrer' : 'noopener noreferrer sponsored'}
                className="w-full"
                onClick={() => trackEvent('affiliate_link_clicked', { source: 'affiliate_page', partner: firm.id, affiliate: firm.affiliate !== false })}
              >
                <Button className="w-full bg-gradient-to-r from-amber-500 via-yellow-400 to-amber-500 bg-[length:200%_100%] animate-[shimmer_3s_ease-in-out_infinite] motion-reduce:animate-none text-black font-semibold rounded-lg text-sm shadow-lg hover:shadow-xl hover:scale-[1.02] transition-[transform,box-shadow] duration-300">
                  Visit {firm.name}
                  <ArrowSquareOut className="ml-2 h-4 w-4" />
                </Button>
              </a>
            ) : (
              <Button
                disabled
                variant="outline"
                className="w-full rounded-lg text-sm font-semibold border-border/50 text-muted-foreground cursor-not-allowed"
              >
                Coming Soon
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function Affiliate() {
  return (
    <>
      <SEOMeta />
      <div className="min-h-screen bg-background flex flex-col">

        <MarketingHeader />

        <HeroGeometric
          title1="Prop Firm"
          title2="Affiliate Partners"
          subtitle="Exclusive discounts on the best prop firm challenges. Use the codes below to save on your next evaluation."
          compact
          showCTA={false}
        />

        <section className="px-4 sm:px-6 -mt-6 sm:-mt-8 relative z-10">
          <div className="container mx-auto max-w-4xl">
            <div className="rounded-xl border border-border/50 bg-card/80 backdrop-blur-sm px-5 py-4 text-sm text-muted-foreground leading-relaxed flex items-start gap-3">
              <span className="text-amber-500/70 text-base leading-none mt-0.5 shrink-0">*</span>
              <p>
                <span className="font-semibold text-foreground">Affiliate disclosure</span>{' '}
                These are affiliate links. FreeTradeJournal may earn a commission if you sign up through them, at no extra cost to you. We only list firms we believe are reputable.
              </p>
            </div>
          </div>
        </section>

        <section className="py-16 px-4 sm:px-6 bg-background">
          <div className="container mx-auto max-w-4xl">
            <div className="mb-10 flex flex-col sm:flex-row sm:items-end justify-between gap-6 border-b border-border/50 pb-8">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-amber-500 mb-3">Partner firms</p>
                <h2 className="text-3xl sm:text-4xl font-bold leading-[1.1]">
                  Save on your next<br />
                  <span className="text-amber-500">challenge.</span>
                </h2>
              </div>
              <p className="text-muted-foreground max-w-xs text-sm leading-relaxed">
                Exclusive codes and discounts negotiated for FreeTradeJournal users.
              </p>
            </div>

            <div className="flex flex-col gap-4">
              {FIRMS.map((firm) => (
                <FirmRow key={firm.id} firm={firm} />
              ))}
            </div>
          </div>
        </section>

        <section className="py-16 px-4 sm:px-6 bg-background">
          <div className="container mx-auto max-w-4xl">
            <div className="mb-10 flex flex-col sm:flex-row sm:items-end justify-between gap-6 border-b border-border/50 pb-8">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-amber-500 mb-3">Apps we use</p>
                <h2 className="text-3xl sm:text-4xl font-bold leading-[1.1]">
                  Beyond the<br />
                  <span className="text-amber-500">journal.</span>
                </h2>
              </div>
              <p className="text-muted-foreground max-w-xs text-sm leading-relaxed">
                Trading apps we genuinely use alongside FreeTradeJournal.
              </p>
            </div>

            <div className="flex flex-col gap-4">
              {APPS.map((app) => (
                <FirmRow key={app.id} firm={app} />
              ))}
            </div>
          </div>
        </section>

        <section className="py-16 px-4 sm:px-6 bg-background">
          <div className="container mx-auto max-w-4xl">
            <div className="mb-10 flex flex-col sm:flex-row sm:items-end justify-between gap-6 border-b border-border/50 pb-8">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-amber-500 mb-3">At a glance</p>
                <h2 className="text-3xl sm:text-4xl font-bold leading-[1.1]">
                  Compare prop<br />
                  <span className="text-amber-500">firms.</span>
                </h2>
              </div>
              <p className="text-muted-foreground max-w-xs text-sm leading-relaxed">
                Side-by-side comparison of evaluation rules, profit splits, and pricing.
              </p>
            </div>

            <div className="overflow-x-auto scrollbar-hide rounded-xl border border-border/40">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border/40 bg-muted/30">
                    <th className="text-left py-3.5 px-4 font-semibold text-foreground">Firm</th>
                    <th className="text-left py-3.5 px-4 font-semibold text-foreground">Market</th>
                    <th className="text-left py-3.5 px-4 font-semibold text-foreground">Eval Type</th>
                    <th className="text-left py-3.5 px-4 font-semibold text-foreground">Max Funding</th>
                    <th className="text-left py-3.5 px-4 font-semibold text-foreground">Profit Split</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/30">
                  <tr className="hover:bg-muted/20 transition-colors">
                    <td className="py-3 px-4"><span className="inline-flex items-center rounded-md bg-zinc-950 dark:bg-transparent px-2 py-1 dark:p-0"><img src="/images/partners/the5ers.svg" alt="The5%ers" className="h-8 max-w-[5rem] object-contain" /></span></td>
                    <td className="py-3 px-4 text-muted-foreground">Forex, Metals, Indices, Crypto</td>
                    <td className="py-3 px-4 text-muted-foreground">Instant / 1-step / 2-step / 3-step</td>
                    <td className="py-3 px-4 text-muted-foreground">$4M (scaling)</td>
                    <td className="py-3 px-4 text-muted-foreground">50% –100%</td>
                  </tr>
                  <tr className="hover:bg-muted/20 transition-colors">
                    <td className="py-3 px-4"><span className="inline-flex items-center rounded-md bg-zinc-950 dark:bg-transparent px-2 py-1 dark:p-0"><img src="/images/partners/ftmo.png" alt="FTMO" className="h-8 max-w-[5rem] object-contain" /></span></td>
                    <td className="py-3 px-4 text-muted-foreground">Forex, Indices, Commodities, Crypto</td>
                    <td className="py-3 px-4 text-muted-foreground">1-step / 2-step</td>
                    <td className="py-3 px-4 text-muted-foreground">$2M (scaling)</td>
                    <td className="py-3 px-4 text-muted-foreground">80% –90%</td>
                  </tr>
                  <tr className="hover:bg-muted/20 transition-colors">
                    <td className="py-3 px-4"><span className="inline-flex items-center rounded-md bg-zinc-950 dark:bg-transparent px-2 py-1 dark:p-0"><img src="/images/partners/fundednext.svg" alt="FundedNext" className="h-8 max-w-[5rem] object-contain" /></span></td>
                    <td className="py-3 px-4 text-muted-foreground">Forex, Indices, Commodities, Crypto</td>
                    <td className="py-3 px-4 text-muted-foreground">1-step / 2-step</td>
                    <td className="py-3 px-4 text-muted-foreground">$4M (scaling)</td>
                    <td className="py-3 px-4 text-muted-foreground">80% –95%</td>
                  </tr>
                  <tr className="hover:bg-muted/20 transition-colors">
                    <td className="py-3 px-4"><span className="inline-flex items-center rounded-md bg-zinc-950 dark:bg-transparent px-2 py-1 dark:p-0"><img src="/images/partners/toponetrader.svg" alt="Top One Futures" className="h-8 max-w-[5rem] object-contain" /></span></td>
                    <td className="py-3 px-4 text-muted-foreground">CME Futures</td>
                    <td className="py-3 px-4 text-muted-foreground">1-step / Instant</td>
                    <td className="py-3 px-4 text-muted-foreground">$150K per account</td>
                    <td className="py-3 px-4 text-muted-foreground">90%</td>
                  </tr>
                  <tr className="hover:bg-muted/20 transition-colors">
                    <td className="py-3 px-4"><span className="inline-flex items-center rounded-md bg-zinc-950 dark:bg-transparent px-2 py-1 dark:p-0"><img src="/images/partners/apex.webp" alt="Apex Trader Funding" className="h-8 max-w-[5rem] object-contain" /></span></td>
                    <td className="py-3 px-4 text-muted-foreground">CME Futures</td>
                    <td className="py-3 px-4 text-muted-foreground">1-step (no time limit)</td>
                    <td className="py-3 px-4 text-muted-foreground">$150K (x20 accounts)</td>
                    <td className="py-3 px-4 text-muted-foreground">100% first $25K, then 90%</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground mt-4">Use code <span className="font-mono font-medium text-amber-500">ZBY34</span> for 5% off The5%ers challenges.</p>
          </div>
        </section>

        <FAQSection compact
          faqs={AFFILIATE_FAQS}
          title="Prop Firm"
          subtitle="Common questions about prop firm challenges, discounts, and how to track your funded accounts"
          id="faq-structured-data-affiliate"
        />

        <Footer7 {...footerConfig} />
      </div>
    </>
  );
}