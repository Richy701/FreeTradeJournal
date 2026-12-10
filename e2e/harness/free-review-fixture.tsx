// Served only by free-review-check.ts with local auth and AI fixtures.
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { AIAnalysis } from '@/components/ai-analysis';
import { DEMO_TRADES } from '@/data/demo-data';
import '@/index.css';
createRoot(document.getElementById('root')!).render(<BrowserRouter><main className="mx-auto max-w-3xl p-4"><AIAnalysis trades={DEMO_TRADES} /></main></BrowserRouter>);
