// CSV Parser for trading platform data
// Futures contract multipliers live in the shared P&L module so every code
// path (manual entry, quick-add, imports) prices contracts identically.
import { getFuturesMultiplier } from '@/lib/pnl';

export interface ParsedTrade {
  symbol: string;
  side: 'long' | 'short';
  entryPrice: string;
  exitPrice: string;
  quantity: string;
  pnl: string;
  date: string;
  entryDate?: string;
  exitDate?: string;
  commission?: string;
  fees?: string;
  // Positive = cost (the app's convention: net = gross - commission - fees - swap).
  // Only screenshot import sets this today; CSV parsers leave it undefined.
  swap?: string;
  // True when `pnl` is ALREADY net of commissions/fees (e.g. NinjaTrader's Grid
  // "Profit" column). The importer must then NOT subtract costs from it again.
  pnlIsNet?: boolean;
}

export interface CSVParseResult {
  success: boolean;
  trades: ParsedTrade[];
  errors: string[];
  /** Non-fatal problems the user should see (e.g. future-dated trades). */
  warnings?: string[];
  summary: {
    totalRows: number;
    successfulParsed: number;
    failed: number;
    dateRange: {
      earliest: string;
      latest: string;
    } | null;
  };
}

// Common column mappings for different trading platforms
const COLUMN_MAPPINGS = {
  // Your current format (MT5-like) + Topstep + other prop firms
  standard: {
    symbol: ['Symbol', 'Instrument', 'Pair', 'ContractName', 'Contract', 'Market'],
    side: ['Side', 'Type', 'Direction', 'Action', 'B/S', 'Buy/Sell', 'Market pos.', 'Market position', 'Opening direction', "Sens d'ouverture"],
    // cTrader writes "Entry price" / "Closing price" ("Cours d'entrée" / "Price de clôture" in French).
    openPrice: ['Open Price', 'Entry Price', 'Opening Price', "Cours d'entrée", 'Open', 'Entry', 'EntryPrice', 'Avg Entry Price'],
    closePrice: ['Close Price', 'Exit Price', 'Closing Price', 'Price de clôture', 'Cours de clôture', 'Close', 'Exit', 'ExitPrice', 'Avg Exit Price'],
    quantity: ['Lots', 'Volume', 'Size', 'Quantity', 'Units', 'Qty', 'Filled Qty', 'Shares', 'Amount', 'Quantité'],
    pnl: ['PnL', 'Profit', 'P&L', 'Gain', 'Net P/L', 'Realized P/L', 'Realized P&L', 'Net Profit', 'ProfitLoss', 'Net $', '$ nets'],
    openTime: ['Open Time', 'Entry Time', 'Opening Time', 'Entry DT', 'Date', 'Time', 'Open Date', 'EnteredAt', 'TradeDay', 'Heure'],
    closeTime: ['Close Time', 'Exit Time', 'Closing Time', 'Exit DT', 'Close Date', 'ExitedAt', 'Heure de clôture'],
    commission: ['Commission', 'Commissions'],
    fees: ['Fees', 'Fee', 'Total Fees', 'Net Fees', 'Exchange Fees'],
  }
};

// Sniff the field delimiter from the header line. European brokers export
// semicolon-delimited CSVs (with decimal commas), and some platforms export
// tab-separated — both produce single-column garbage if we assume a comma.
function detectDelimiter(lines: string[]): string {
  const sample = lines.find(l => l.trim()) || '';
  const counts: Record<string, number> = {
    ',': (sample.match(/,/g) || []).length,
    ';': (sample.match(/;/g) || []).length,
    '\t': (sample.match(/\t/g) || []).length,
  };
  let best = ',';
  for (const d of [';', '\t']) {
    if (counts[d] > counts[best]) best = d;
  }
  return best;
}

function parseCSVLine(line: string, delimiter: string = ','): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];

    if (char === '"') {
      // RFC 4180 escaped quote: "" inside a quoted field is a literal quote.
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }

  result.push(current.trim());
  return result.map(field => field.replace(/^["']|["']$/g, ''));
}

// Decide comma-vs-dot decimals from the VALUES, not the delimiter. A
// semicolon-delimited file with US decimals had its dots stripped (100x
// blowup) and a comma-delimited EU file with quoted "1234,56" fields lost its
// commas the same way. Falls back to the old delimiter heuristic when the
// sample gives no evidence either way.
function detectDecimalComma(lines: string[], delimiter: string): boolean {
  let commaScore = 0;
  let dotScore = 0;
  for (const line of lines.slice(0, 50)) {
    for (const field of parseCSVLine(line, delimiter)) {
      const v = field.replace(/[$£€¥₹\s()]/g, '');
      if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(v) || /^-?\d+,\d{1,2}$/.test(v)) commaScore++;
      else if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(v) || /^-?\d+\.\d{1,2}$/.test(v)) dotScore++;
    }
  }
  if (commaScore === 0 && dotScore === 0) return delimiter === ';';
  return commaScore > dotScore;
}

// Compare headers loosely: case-insensitive, snake_case read as spaces
// ("opening_price"), and the leading "=" some exports (IG) put on every header
// to stop spreadsheets re-typing the cell.
function normalizeHeaderName(h: string): string {
  return h.trim().replace(/^=/, '').replace(/^"(.*)"$/, '$1').toLowerCase().replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
}

const TIME_HEADER = /\b(time|date|dt|timestamp)\b/;

export function findColumnIndex(headers: string[], possibleNames: string[]): number {
  const normalized = headers.map(normalizeHeaderName);

  // Pass 1: exact (case-insensitive) match. This is the most reliable and avoids
  // substring collisions — e.g. a "Close Price" candidate of "Exit" must not match
  // the "ExitedAt" timestamp column that some brokers (Topstep) place before the
  // real "ExitPrice" column.
  for (const name of possibleNames) {
    const target = normalizeHeaderName(name);
    const exact = normalized.indexOf(target);
    if (exact !== -1) return exact;
  }

  // Pass 2: substring match as a fallback for headers that aren't exact (e.g. a
  // "P/L" header matching a "Net P/L" candidate). Skip empty cells: an empty
  // header would match every candidate (target.includes('') is always true),
  // which lets a data row's blank cells masquerade as a header row. A candidate
  // that isn't itself a time name never lands on a time column: "Open" must not
  // read prices out of an "opening_time_utc" column that sits before
  // "opening_price".
  for (const name of possibleNames) {
    const target = normalizeHeaderName(name);
    const targetIsTime = TIME_HEADER.test(target);
    const index = normalized.findIndex(h =>
      h !== '' && (targetIsTime || !TIME_HEADER.test(h)) && (h.includes(target) || target.includes(h))
    );
    if (index !== -1) return index;
  }

  return -1;
}

// Normalize a numeric string to a JS-parseable form. When `decimalComma` is set
// (European exports), "1.234,56" → "1234.56"; otherwise "1,234.56" → "1234.56".
function cleanNumeric(value: string, decimalComma: boolean = false): string {
  // Unicode minus (U+2212) appears in some broker exports — without this a
  // loss imports as a gain.
  let s = (value || '').replace(/−/g, '-').replace(/[$£€¥₹\s]/g, '');
  // Accounting-style negatives wrap the value in parentheses ("(75.90)" = -75.90).
  // NinjaTrader and other exports use these for losses; stripping the parens
  // without honoring the sign would flip every loss into a gain.
  const negative = /^\(.*\)$/.test(s);
  if (decimalComma) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else {
    s = s.replace(/,/g, '');
  }
  s = s.replace(/[^0-9.\-]/g, '');
  return negative && s ? `-${s.replace(/-/g, '')}` : s;
}

function parseCurrency(value: string, decimalComma: boolean = false): number {
  return parseFloat(cleanNumeric(value, decimalComma)) || 0;
}

function formatLocalDateTime(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const h = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  const s = String(date.getSeconds()).padStart(2, '0');
  return `${y}-${m}-${d}T${h}:${min}:${s}`;
}

// Parse a clock string "HH:MM[:SS] [AM|PM]" into 24-hour components. Returns
// null if it isn't a clock. Handles AM/PM, which broker exports commonly use and
// which a naive split(':') mangles (seconds become NaN, every PM collapses to AM).
function parseClock(timePart: string): { h: number; m: number; s: number } | null {
  // Fractional seconds ("22:42:07.123") are accepted and truncated — without
  // this a Tradovate fill time with ms lost its whole clock and landed at midnight.
  const m = timePart.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(AM|PM)?$/i);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const ap = (m[4] || '').toUpperCase();
  if (ap === 'PM' && h < 12) h += 12;
  if (ap === 'AM' && h === 12) h = 0;
  return { h, m: parseInt(m[2], 10), s: m[3] ? parseInt(m[3], 10) : 0 };
}

// `dayFirst`: true = DD/MM, false = MM/DD, undefined = auto (per-value heuristic,
// US default when ambiguous). Inferred for the whole file by detectDayFirst().
function parseDateString(dateStr: string, dayFirst?: boolean): string {
  try {
    // Strip timezone offset suffix like "+00:00" or "-06:00"
    const cleaned = dateStr.replace(/\s*[+-]\d{2}:\d{2}\s*$/, '').trim();

    let date: Date;

    // Format with slashes, dots or dashes: DD/MM/YYYY or MM/DD/YYYY, optionally
    // with time. (MT4/European exports use "2025.08.28" or "28.08.2025"; Indian
    // broker exports use "19-08-2026".) A 1-2 digit first part is what separates
    // these from ISO "2026-08-19", which the '-' branch below still owns. Dashed
    // day-first dates used to fall into that ISO branch and read the day as the
    // year, landing every 2026 trade in the 1920s.
    const slashDate = /^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}/.test(cleaned);
    if (slashDate) {
      const spaceIdx = cleaned.search(/[ T]/);
      const datePart = spaceIdx >= 0 ? cleaned.slice(0, spaceIdx) : cleaned;
      const timePart = spaceIdx >= 0 ? cleaned.slice(spaceIdx + 1).trim() : '';
      const parts = datePart.split(/[./-]/);
      const a = parseInt(parts[0]);
      const b = parseInt(parts[1]);
      let year = parseInt(parts[2]);
      // Two-digit years ("6/10/26") must map to 2000+; new Date(26, ...) would
      // otherwise land in 1926 and silently poison all-time stats.
      if (parts[2].length <= 2) year += year < 70 ? 2000 : 1900;

      let month: number, day: number;
      // A value > 12 is unambiguous. Otherwise honor the file-level dayFirst hint;
      // fall back to MM/DD (US) when there's no hint.
      if (a > 12) {
        month = b - 1; day = a;
      } else if (b > 12) {
        month = a - 1; day = b;
      } else if (dayFirst === true) {
        month = b - 1; day = a;
      } else {
        month = a - 1; day = b;
      }

      const clock = timePart ? parseClock(timePart) : null;
      date = clock
        ? new Date(year, month, day, clock.h, clock.m, clock.s)
        : new Date(year, month, day);
    }
    // Format: "2025-08-28" or "2025-08-28 00:37:54" or "2025-08-28T14:30:00",
    // optionally with an AM/PM clock.
    else if (cleaned.includes('-')) {
      const sep = cleaned.search(/[ T]/);
      if (sep >= 0) {
        const [y, m, d] = cleaned.slice(0, sep).split('-').map(Number);
        const clock = parseClock(cleaned.slice(sep + 1));
        date = clock
          ? new Date(y, m - 1, d, clock.h, clock.m, clock.s)
          : new Date(cleaned.replace(' ', 'T'));
      } else {
        const [y, m, d] = cleaned.split('-').map(Number);
        date = new Date(y, m - 1, d);
      }
      if (isNaN(date.getTime())) {
        const [y, m, d] = cleaned.split(/[\sT]/)[0].split('-').map(Number);
        date = new Date(y, m - 1, d);
      }
    }
    // Fallback
    else {
      date = new Date(cleaned);
    }

    if (isNaN(date.getTime())) {
      return formatLocalDateTime(new Date());
    }

    return formatLocalDateTime(date);
  } catch {
    return formatLocalDateTime(new Date());
  }
}

// For exports with no Buy/Sell column: a long profits when price rises, a short
// when it falls, so the P&L sign against the price move gives the side. A flat
// price or a zero P&L can't tell them apart and falls back to long.
function inferSide(openPrice: string, closePrice: string, pnl: string, decimalComma: boolean): string {
  const move = parseFloat(cleanNumeric(closePrice, decimalComma)) - parseFloat(cleanNumeric(openPrice, decimalComma));
  const result = parseCurrency(pnl, decimalComma);
  if (!isFinite(move) || !isFinite(result) || move === 0 || result === 0) return 'long';
  return Math.sign(move) === Math.sign(result) ? 'long' : 'short';
}

// Split an export into lines whatever its line endings: Windows (\r\n), Unix
// (\n) or a bare \r, which some exports use and which otherwise reads the whole
// file as one header line.
function splitLines(content: string): string[] {
  return content.replace(/\r\n?/g, '\n').trim().split('\n');
}

function normalizeSide(side: string): 'long' | 'short' {
  const normalized = side.toLowerCase().trim();
  // Include single-letter "B" (Buy) and bare "bought" — some brokers/cTrader use
  // B/S, which previously fell through to 'short' and inverted every long.
  if (['buy', 'long', 'l', 'bid', 'b', 'bought', 'achat'].includes(normalized)) {
    return 'long';
  }
  return 'short';
}

// Infer whether a column of slash/dot/dash dates is DD/MM (day-first) or MM/DD by
// scanning every value: a first part > 12 proves day-first, a second part > 12
// proves month-first. Returns undefined when the file is genuinely ambiguous
// (no value exceeds 12) or self-contradictory, so the caller can fall back.
function detectDayFirst(dateStrings: string[]): boolean | undefined {
  let sawDayFirst = false;
  let sawMonthFirst = false;
  for (const s of dateStrings) {
    const m = (s || '').trim().match(/^(\d{1,2})[./-](\d{1,2})[./-]\d{2,4}/);
    if (!m) continue;
    const a = parseInt(m[1], 10);
    const b = parseInt(m[2], 10);
    if (a > 12) sawDayFirst = true;
    if (b > 12) sawMonthFirst = true;
  }
  if (sawDayFirst && !sawMonthFirst) return true;
  if (sawMonthFirst && !sawDayFirst) return false;
  return undefined;
}

// Broker clocks can legitimately run ahead of the user's (up to ~a day), so
// only dates further out than this count as "in the future".
const FUTURE_TOLERANCE_MS = 48 * 60 * 60 * 1000;

// Second chance for files detectDayFirst() can't decide (every date has day and
// month ≤ 12): if one reading puts trades in the future and the other doesn't,
// the past-only reading is the right one. A real 10/03 (10 March) file imported
// in August otherwise defaults to MM/DD and lands on 3 October — a date that
// hasn't happened. Returns undefined when both or neither reading is future-free.
function resolveAmbiguousDayFirst(dateStrings: string[]): boolean | undefined {
  const limit = Date.now() + FUTURE_TOLERANCE_MS;
  let monthFirstFuture = false;
  let dayFirstFuture = false;
  for (const s of dateStrings) {
    const m = (s || '').trim().match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/);
    if (!m) continue;
    const a = parseInt(m[1], 10);
    const b = parseInt(m[2], 10);
    let year = parseInt(m[3], 10);
    if (m[3].length <= 2) year += year < 70 ? 2000 : 1900;
    if (new Date(year, a - 1, b).getTime() > limit) monthFirstFuture = true;
    if (new Date(year, b - 1, a).getTime() > limit) dayFirstFuture = true;
    if (monthFirstFuture && dayFirstFuture) return undefined;
  }
  if (monthFirstFuture && !dayFirstFuture) return true;
  if (dayFirstFuture && !monthFirstFuture) return false;
  return undefined;
}

// Post-parse guard for every import path: trades dated in the future are
// impossible, so surface them instead of letting them sit silently in months
// nobody looks at (wrong day/month order is the usual cause).
function flagFutureTrades(result: CSVParseResult): CSVParseResult {
  const limit = Date.now() + FUTURE_TOLERANCE_MS;
  const future = result.trades.filter(
    (t) => new Date(t.entryDate || t.date).getTime() > limit
  ).length;
  if (future > 0) {
    result.warnings = [
      ...(result.warnings || []),
      `${future} trade${future === 1 ? ' is' : 's are'} dated in the future — the file's day and month may be swapped. Check the dates after import.`,
    ];
  }
  return result;
}

// ─── IBKR Detection & Parsing ───────────────────────────────

// IBKR FlexQuery date format: "20241128" or "20241128;10:30:45" or "2024-11-28 10:30:45"
function parseIBKRDate(dateStr: string): string {
  if (!dateStr) return formatLocalDateTime(new Date());
  const cleaned = dateStr.trim().replace(';', ' ');
  // YYYYMMDD or YYYYMMDD HH:MM:SS format
  if (/^\d{8}/.test(cleaned)) {
    const y = cleaned.slice(0, 4);
    const m = cleaned.slice(4, 6);
    const d = cleaned.slice(6, 8);
    const timePart = cleaned.slice(8).trim();
    if (timePart) {
      const tp = timePart.split(':').map(Number);
      return formatLocalDateTime(new Date(+y, +m - 1, +d, tp[0] || 0, tp[1] || 0, tp[2] || 0));
    }
    return `${y}-${m}-${d}T00:00:00`;
  }
  return parseDateString(cleaned);
}

// Detect IBKR Closed Positions format: has OpenDateTime + CloseDateTime + FifoPnlRealized
function isIBKRClosedPositions(headers: string[]): boolean {
  const h = headers.map(x => x.toLowerCase());
  return (
    h.some(x => x === 'opendatetime' || x === 'opendate') &&
    h.some(x => x === 'closedatetime' || x === 'closedate') &&
    h.some(x => x.includes('fifopnl') || x.includes('realizedpnl'))
  );
}

// Detect IBKR Trades/Executions format: has Open/CloseIndicator + FifoPnlRealized
function isIBKRTradesFormat(headers: string[]): boolean {
  const h = headers.map(x => x.toLowerCase());
  return (
    h.some(x => x === 'open/closeindicator' || x === 'openclose') &&
    h.some(x => x.includes('fifopnl') || x.includes('tradeprice'))
  );
}

function parseIBKRClosedPositions(lines: string[], headers: string[]): CSVParseResult {
  const result: CSVParseResult = {
    success: false, trades: [], errors: [],
    summary: { totalRows: 0, successfulParsed: 0, failed: 0, dateRange: null },
  };

  const h = headers.map(x => x.toLowerCase());
  const col = {
    symbol:     h.findIndex(x => x === 'symbol'),
    buySell:    h.findIndex(x => x === 'buy/sell' || x === 'buysell'),
    quantity:   h.findIndex(x => x === 'quantity'),
    openPrice:  h.findIndex(x => x === 'tradeprice' || x === 'openprice' || x === 'open price'),
    closePrice: h.findIndex(x => x === 'closeprice' || x === 'close price'),
    pnl:        h.findIndex(x => x.includes('fifopnl') || x.includes('realizedpnl') || x === 'realizedpl'),
    openDate:   h.findIndex(x => x === 'opendatetime' || x === 'opendate'),
    closeDate:  h.findIndex(x => x === 'closedatetime' || x === 'closedate'),
  };

  const dates: string[] = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    result.summary.totalRows++;

    try {
      const fields = parseCSVLine(line);
      const symbol = col.symbol >= 0 ? fields[col.symbol]?.trim() : '';
      const buySell = col.buySell >= 0 ? fields[col.buySell]?.trim().toUpperCase() : '';
      const quantity = col.quantity >= 0 ? Math.abs(parseFloat(cleanNumeric(fields[col.quantity] || '')) || 0) : 0;
      const openPrice = col.openPrice >= 0 ? parseFloat(cleanNumeric(fields[col.openPrice] || '')) : NaN;
      const closePrice = col.closePrice >= 0 ? parseFloat(cleanNumeric(fields[col.closePrice] || '')) : NaN;
      const pnl = col.pnl >= 0 ? parseFloat(cleanNumeric(fields[col.pnl] || '')) : NaN;
      const openDateStr = col.openDate >= 0 ? parseIBKRDate(fields[col.openDate] || '') : '';
      const closeDateStr = col.closeDate >= 0 ? parseIBKRDate(fields[col.closeDate] || '') : '';
      const date = closeDateStr || openDateStr || formatLocalDateTime(new Date());

      if (!symbol || !buySell || !quantity || isNaN(pnl)) {
        result.errors.push(`Row ${i + 1}: Missing required fields`);
        result.summary.failed++;
        continue;
      }

      // In closed positions: BUY/SELL refers to the closing trade direction
      // SELL to close = was long; BUY to close = was short
      const side: 'long' | 'short' = buySell === 'SELL' ? 'long' : 'short';

      // Calculate entry price if not directly available. The price move is
      // pnl / (contracts × $-per-point) — dropping the futures multiplier
      // reconstructed an ES entry 490 points away from reality.
      let entryPrice = openPrice;
      let exitPrice = closePrice;
      const perUnit = quantity * getFuturesMultiplier(symbol);
      if (isNaN(entryPrice) && !isNaN(exitPrice) && quantity > 0) {
        entryPrice = side === 'long'
          ? exitPrice - pnl / perUnit
          : exitPrice + pnl / perUnit;
      } else if (isNaN(exitPrice) && !isNaN(entryPrice) && quantity > 0) {
        exitPrice = side === 'long'
          ? entryPrice + pnl / perUnit
          : entryPrice - pnl / perUnit;
      }

      dates.push(date);
      result.trades.push({
        symbol,
        side,
        entryPrice: isNaN(entryPrice) ? '0' : entryPrice.toFixed(6),
        exitPrice: isNaN(exitPrice) ? '0' : exitPrice.toFixed(6),
        quantity: quantity.toString(),
        pnl: pnl.toFixed(2),
        date,
        entryDate: openDateStr || date,
        exitDate: closeDateStr || date,
      });
      result.summary.successfulParsed++;
    } catch {
      result.errors.push(`Row ${i + 1}: Parse error`);
      result.summary.failed++;
    }
  }

  if (dates.length > 0) {
    const sorted = dates.sort();
    result.summary.dateRange = { earliest: sorted[0], latest: sorted[sorted.length - 1] };
  }
  result.success = result.trades.length > 0;
  if (!result.success) result.errors.push('No completed trades found in IBKR Closed Positions export');
  return result;
}

function parseIBKRTrades(lines: string[], headers: string[]): CSVParseResult {
  const result: CSVParseResult = {
    success: false, trades: [], errors: [],
    summary: { totalRows: 0, successfulParsed: 0, failed: 0, dateRange: null },
  };

  const h = headers.map(x => x.toLowerCase());
  const col = {
    symbol:    h.findIndex(x => x === 'symbol'),
    buySell:   h.findIndex(x => x === 'buy/sell' || x === 'buysell'),
    quantity:  h.findIndex(x => x === 'quantity'),
    price:     h.findIndex(x => x === 'tradeprice' || x === 'price'),
    pnl:       h.findIndex(x => x.includes('fifopnl') || x === 'realizedpnl'),
    indicator: h.findIndex(x => x === 'open/closeindicator' || x === 'openclose'),
    dateTime:  h.findIndex(x => x === 'datetime' || x === 'tradedate' || x === 'date'),
  };

  // We pair O (open) executions with C (close) executions by symbol+side, FIFO
  type Execution = { price: number; quantity: number; date: string; side: string };
  const openQueues = new Map<string, Execution[]>(); // key = symbol:side
  const dates: string[] = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    result.summary.totalRows++;

    try {
      const fields = parseCSVLine(line);
      const symbol = col.symbol >= 0 ? fields[col.symbol]?.trim() : '';
      const buySell = col.buySell >= 0 ? fields[col.buySell]?.trim().toUpperCase() : '';
      const quantity = Math.abs(parseFloat(cleanNumeric((col.quantity >= 0 ? fields[col.quantity] : '0') || '0')) || 0);
      const price = parseFloat(cleanNumeric((col.price >= 0 ? fields[col.price] : '0') || '0'));
      const pnlRaw = col.pnl >= 0 ? parseFloat(cleanNumeric(fields[col.pnl] || '')) : NaN;
      const indicator = col.indicator >= 0 ? fields[col.indicator]?.trim().toUpperCase() : '';
      const date = parseIBKRDate(col.dateTime >= 0 ? fields[col.dateTime] : '');

      if (!symbol || !buySell || !quantity || isNaN(price)) {
        result.errors.push(`Row ${i + 1}: Missing required fields`);
        result.summary.failed++;
        continue;
      }

      if (indicator === 'O' || indicator === 'OPEN') {
        // Opening execution — push to queue
        const key = `${symbol}:${buySell}`;
        if (!openQueues.has(key)) openQueues.set(key, []);
        openQueues.get(key)!.push({ price, quantity, date, side: buySell });
      } else if (indicator === 'C' || indicator === 'CLOSE') {
        // Closing execution — BUY to close = was short, SELL to close = was long
        const isLong = buySell === 'SELL';
        const openKey = `${symbol}:${isLong ? 'BUY' : 'SELL'}`;
        const queue = openQueues.get(openKey) || [];

        let remaining = quantity;
        while (remaining > 0 && queue.length > 0) {
          const open = queue[0];
          const matched = Math.min(remaining, open.quantity);

          // Fallback P&L needs the contract multiplier — a 10-point ES winner
          // is $500/contract, not $10.
          const pnl = !isNaN(pnlRaw) ? pnlRaw * (matched / quantity)
            : isLong
              ? (price - open.price) * matched * getFuturesMultiplier(symbol)
              : (open.price - price) * matched * getFuturesMultiplier(symbol);

          dates.push(date);
          result.trades.push({
            symbol,
            side: isLong ? 'long' : 'short',
            entryPrice: open.price.toFixed(6),
            exitPrice: price.toFixed(6),
            quantity: matched.toString(),
            pnl: pnl.toFixed(2),
            date,
            entryDate: open.date,
            exitDate: date,
          });
          result.summary.successfulParsed++;

          remaining -= matched;
          open.quantity -= matched;
          if (open.quantity <= 0) queue.shift();
        }

        if (remaining > 0) {
          result.errors.push(`${symbol}: Could not match ${remaining} closing units to an open position`);
        }
      }
      // Rows with no indicator treated as complete trades if they have P&L
      else if (!indicator && !isNaN(pnlRaw) && pnlRaw !== 0) {
        const side: 'long' | 'short' = buySell === 'SELL' ? 'long' : 'short';
        const perUnit = quantity * getFuturesMultiplier(symbol);
        const entryPrice = side === 'long' ? price - pnlRaw / perUnit : price + pnlRaw / perUnit;
        dates.push(date);
        result.trades.push({
          symbol, side,
          entryPrice: entryPrice.toFixed(6),
          exitPrice: price.toFixed(6),
          quantity: quantity.toString(),
          pnl: pnlRaw.toFixed(2),
          date,
          entryDate: date,
          exitDate: date,
        });
        result.summary.successfulParsed++;
      }
    } catch {
      result.errors.push(`Row ${i + 1}: Parse error`);
      result.summary.failed++;
    }
  }

  if (dates.length > 0) {
    const sorted = dates.sort();
    result.summary.dateRange = { earliest: sorted[0], latest: sorted[sorted.length - 1] };
  }
  result.success = result.trades.length > 0;
  if (!result.success) result.errors.push('No completed trades found. Ensure your FlexQuery includes both opening and closing executions with the Open/CloseIndicator field.');
  return result;
}

// ─── Shared fill → round-trip pairing ──────────────────────
//
// Fill-level exports (Tradovate Orders, NinjaTrader Executions, TopstepX order
// histories) carry one row per fill, not per trade. This engine walks each
// instrument's fills in time order with a signed net position and a FIFO queue
// of open fills, emitting one ParsedTrade per (opening fill, closing fill)
// slice. Partial fills and position flips (crossing zero) are handled.
//
// Per-fill commission/fees are prorated across the slices a fill contributes
// to and carried onto the trade, so the importer subtracts them exactly once.
// The last slice of a fill takes the remainder, so the per-fill total is
// preserved to the cent.
export interface PairableFill {
  /** Fills are paired within this key (usually the instrument, or account|instrument). */
  group: string;
  /** Symbol written onto the resulting trade and used for the futures multiplier. */
  symbol: string;
  side: 'Buy' | 'Sell';
  price: number;
  qty: number;
  /** Sort key (ms). Ties keep file order. */
  sortKey: number;
  /** Local "YYYY-MM-DDTHH:mm:ss" (parseDateString output) for the trade's entry/exit date. */
  timeIso: string;
  commission?: number;
  fees?: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function pairFillsFifo(fills: PairableFill[], result: CSVParseResult, dates: string[]): void {
  const sorted = fills
    .map((fill, index) => ({ fill, index }))
    .sort((a, b) => (a.fill.sortKey - b.fill.sortKey) || (a.index - b.index))
    .map(x => x.fill);

  const groups = new Map<string, PairableFill[]>();
  for (const fill of sorted) {
    if (!groups.has(fill.group)) groups.set(fill.group, []);
    groups.get(fill.group)!.push(fill);
  }

  // A fill's remaining quantity and unallocated costs while it sits in the
  // queue (or while it is being consumed as the closing side).
  type Leg = { price: number; qty: number; timeIso: string; symbol: string; commission: number; fees: number; hasCosts: boolean };
  const legOf = (fill: PairableFill, qty: number): Leg => ({
    price: fill.price,
    qty,
    timeIso: fill.timeIso,
    symbol: fill.symbol,
    commission: fill.commission ?? 0,
    fees: fill.fees ?? 0,
    hasCosts: fill.commission !== undefined || fill.fees !== undefined,
  });
  // Take `matched` contracts' share of a leg's remaining costs (exact on the last slice).
  const takeCosts = (leg: Leg, matched: number): { commission: number; fees: number } => {
    const last = matched >= leg.qty;
    const commission = last ? leg.commission : round2(leg.commission * matched / leg.qty);
    const fees = last ? leg.fees : round2(leg.fees * matched / leg.qty);
    leg.commission = round2(leg.commission - commission);
    leg.fees = round2(leg.fees - fees);
    return { commission, fees };
  };

  for (const [group, groupFills] of groups) {
    const openQueue: Leg[] = [];
    let position = 0; // signed net position: > 0 long, < 0 short

    for (const fill of groupFills) {
      const signedQty = fill.side === 'Buy' ? fill.qty : -fill.qty;
      const prevPosition = position;
      const isClosing = prevPosition !== 0 && Math.sign(signedQty) !== Math.sign(prevPosition);

      if (isClosing) {
        const closingQty = Math.min(Math.abs(signedQty), Math.abs(prevPosition));
        // The closing leg keeps the fill's FULL quantity so its costs prorate
        // over every contract, including any that flip into a new position.
        const closeLeg = legOf(fill, fill.qty);
        const isLong = prevPosition > 0;
        const multiplier = getFuturesMultiplier(fill.symbol);

        let remaining = closingQty;
        while (remaining > 0 && openQueue.length > 0) {
          const open = openQueue[0];
          const matched = Math.min(remaining, open.qty);

          const pnl = isLong
            ? (fill.price - open.price) * matched * multiplier
            : (open.price - fill.price) * matched * multiplier;

          const openCosts = takeCosts(open, matched);
          const closeCosts = takeCosts(closeLeg, matched);
          const hasCosts = open.hasCosts || closeLeg.hasCosts;
          const commission = round2(openCosts.commission + closeCosts.commission);
          const fees = round2(openCosts.fees + closeCosts.fees);

          dates.push(fill.timeIso);
          result.trades.push({
            symbol: fill.symbol,
            side: isLong ? 'long' : 'short',
            entryPrice: open.price.toFixed(6),
            exitPrice: fill.price.toFixed(6),
            quantity: matched.toString(),
            pnl: pnl.toFixed(2),
            date: fill.timeIso,
            entryDate: open.timeIso,
            exitDate: fill.timeIso,
            ...(hasCosts ? { commission: commission.toFixed(2), fees: fees.toFixed(2) } : {}),
          });
          result.summary.successfulParsed++;

          remaining -= matched;
          open.qty -= matched;
          closeLeg.qty -= matched;
          if (open.qty <= 0) openQueue.shift();
        }

        // Crossing zero: the remainder opens a new position the other way. Its
        // share of the fill's costs is whatever the closing slices did not take.
        const overflowQty = Math.abs(signedQty) - closingQty;
        if (overflowQty > 0) {
          const overflow = legOf(fill, overflowQty);
          overflow.commission = closeLeg.commission;
          overflow.fees = closeLeg.fees;
          openQueue.push(overflow);
        }
      } else {
        openQueue.push(legOf(fill, fill.qty));
      }

      position = prevPosition + signedQty;
    }

    const unmatchedQty = openQueue.reduce((sum, o) => sum + o.qty, 0);
    if (unmatchedQty > 0) {
      result.errors.push(`${group}: ${unmatchedQty} contract(s) still open (no matching close)`);
    }
  }
}

// ─── NinjaTrader Executions export ─────────────────────────
//
// NinjaTrader 8's Executions tab exports one row per FILL: Instrument, Action
// (Buy / Sell / Buy to cover / Sell short), Quantity, Price, Time, ID, E/X
// (Entry/Exit), Position, Order ID, Name, Commission, Rate, Account, Connection.
// The "E/X" column is unique to this layout. The "Trades" grid export (one row
// per round-trip with "Market pos." and "Profit") is a different file and goes
// through the generic path with pnlIsNet — see isNinjaTraderGrid.
export function isNinjaTraderExecutions(headers: string[]): boolean {
  const h = headers.map(x => x.trim().toLowerCase());
  return (
    h.includes('e/x') &&
    h.includes('instrument') &&
    h.includes('action') &&
    h.includes('price') &&
    h.includes('time') &&
    (h.includes('quantity') || h.includes('qty'))
  );
}

function parseNinjaTraderExecutions(lines: string[], headers: string[], delimiter: string, decimalComma: boolean): CSVParseResult {
  const result: CSVParseResult = {
    success: false, trades: [], errors: [],
    summary: { totalRows: 0, successfulParsed: 0, failed: 0, dateRange: null },
  };

  const h = headers.map(x => x.trim().toLowerCase());
  const col = {
    instrument: h.indexOf('instrument'),
    action:     h.indexOf('action'),
    quantity:   h.indexOf('quantity') >= 0 ? h.indexOf('quantity') : h.indexOf('qty'),
    price:      h.indexOf('price'),
    time:       h.indexOf('time'),
    commission: h.findIndex(x => x === 'commission' || x === 'commissions'),
    account:    h.indexOf('account'),
  };

  const rows: string[][] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const fields = parseCSVLine(line, delimiter);
    if (fields.every(f => !f.trim())) continue;
    rows.push(fields);
  }

  // NinjaTrader writes times in the machine's locale ("9/8/2026 9:31:05 AM" or
  // "08/09/2026 09:31:05"), so infer day-first from the whole column.
  const timeSamples = rows.map(f => f[col.time] || '');
  const dayFirst = detectDayFirst(timeSamples) ?? resolveAmbiguousDayFirst(timeSamples);

  const fills: PairableFill[] = [];
  for (let r = 0; r < rows.length; r++) {
    const fields = rows[r];
    result.summary.totalRows++;
    const rowNo = r + 2;

    const instrument = (fields[col.instrument] || '').trim();
    const action = (fields[col.action] || '').trim().toLowerCase();
    const qty = Math.abs(parseFloat(cleanNumeric(fields[col.quantity] || '', decimalComma)) || 0);
    const price = parseFloat(cleanNumeric(fields[col.price] || '', decimalComma));
    const timeRaw = (fields[col.time] || '').trim();

    if (!instrument || !qty || !isFinite(price) || price <= 0 || !timeRaw) {
      result.errors.push(`Row ${rowNo}: Missing instrument, quantity, price, or time`);
      result.summary.failed++;
      continue;
    }

    // "Buy to cover" closes a short; "Sell short" opens one. Net-position
    // pairing only needs the direction of the fill.
    const side: 'Buy' | 'Sell' | null =
      action.startsWith('buy') ? 'Buy' : action.startsWith('sell') ? 'Sell' : null;
    if (!side) {
      result.errors.push(`Row ${rowNo}: Unrecognized action "${fields[col.action]}"`);
      result.summary.failed++;
      continue;
    }

    const timeIso = parseDateString(timeRaw, dayFirst);
    const account = col.account >= 0 ? (fields[col.account] || '').trim() : '';
    const commission = col.commission >= 0
      ? Math.abs(parseCurrency(fields[col.commission] || '', decimalComma))
      : undefined;

    fills.push({
      group: account ? `${account}|${instrument}` : instrument,
      symbol: instrument,
      side,
      price,
      qty,
      sortKey: new Date(timeIso).getTime(),
      timeIso,
      commission,
    });
  }

  const dates: string[] = [];
  pairFillsFifo(fills, result, dates);

  if (dates.length > 0) {
    const sorted = dates.sort();
    result.summary.dateRange = { earliest: sorted[0], latest: sorted[sorted.length - 1] };
  }
  result.success = result.trades.length > 0;
  if (!result.success) {
    result.errors.push('No completed trades found. Ensure your NinjaTrader Executions export contains both entry and exit fills.');
  }
  return result;
}

// ─── Tradovate Detection & Parsing ─────────────────────────

function isTradovateFormat(headers: string[]): boolean {
  const h = headers.map(x => x.toLowerCase().trim());
  return (
    h.some(x => x === 'b/s') &&
    h.some(x => x === 'product' || x === 'product description') &&
    h.some(x => x === 'avg fill price' || x === 'avgprice') &&
    h.some(x => x === 'filled qty' || x === 'filledqty') &&
    h.some(x => x === 'status')
  );
}

function parseTradovateTimestamp(ts: string): number {
  if (!ts) return 0;
  const cleaned = ts.replace(/\s*[+-]\d{2}:\d{2}\s*$/, '').trim();
  // Try ISO-ish: "2026-04-02T22:42:07.000Z" or "2026-04-02 22:42:07"
  const d = new Date(cleaned);
  if (!isNaN(d.getTime())) return d.getTime();
  // Try MM/DD/YYYY HH:MM:SS
  const match = cleaned.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{2}):(\d{2}):(\d{2})/);
  if (match) {
    const [, mm, dd, yyyy, hh, min, ss] = match;
    return new Date(+yyyy, +mm - 1, +dd, +hh, +min, +ss).getTime();
  }
  return 0;
}

function parseTradovateOrders(lines: string[], headers: string[]): CSVParseResult {
  const result: CSVParseResult = {
    success: false,
    trades: [],
    errors: [],
    summary: { totalRows: 0, successfulParsed: 0, failed: 0, dateRange: null },
  };

  const h = headers.map(x => x.toLowerCase().trim());
  const col = {
    buySell:     h.findIndex(x => x === 'b/s'),
    contract:    h.findIndex(x => x === 'contract'),
    product:     h.findIndex(x => x === 'product'),
    avgPrice:    h.findIndex(x => x === 'avg fill price'),
    avgPrice2:   h.findIndex(x => x === 'avgprice'),
    filledQty:   h.findIndex(x => x === 'filled qty'),
    filledQty2:  h.findIndex(x => x === 'filledqty'),
    fillTime:    h.findIndex(x => x === 'fill time'),
    date:        h.findIndex(x => x === 'date'),
    status:      h.findIndex(x => x === 'status'),
  };

  interface TradovateFill {
    symbol: string;
    product: string;
    side: 'Buy' | 'Sell';
    price: number;
    qty: number;
    fillTime: string;
    date: string;
  }

  const fills: TradovateFill[] = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    result.summary.totalRows++;

    const fields = parseCSVLine(line);
    const status = (fields[col.status] || '').trim();

    if (status !== 'Filled') continue;

    const buySell = (fields[col.buySell] || '').trim();
    if (buySell !== 'Buy' && buySell !== 'Sell') {
      result.errors.push(`Row ${i + 1}: Unexpected B/S value "${buySell}"`);
      result.summary.failed++;
      continue;
    }

    const priceIdx = col.avgPrice >= 0 ? col.avgPrice : col.avgPrice2;
    const qtyIdx = col.filledQty >= 0 ? col.filledQty : col.filledQty2;
    const price = parseFloat(cleanNumeric(fields[priceIdx] || ''));
    const qty = parseInt(fields[qtyIdx] || '', 10);

    if (!price || isNaN(price) || !qty || qty <= 0) {
      result.errors.push(`Row ${i + 1}: Missing price or quantity`);
      result.summary.failed++;
      continue;
    }

    const contract = (fields[col.contract] || '').trim();
    const product = (fields[col.product] || '').trim();
    const fillTime = col.fillTime >= 0 ? (fields[col.fillTime] || '').trim() : '';
    const dateStr = col.date >= 0 ? (fields[col.date] || '').trim() : '';

    fills.push({
      symbol: contract || product,
      product: product || contract.replace(/[FGHJKMNQUVXZ]\d{1,2}$/, ''),
      side: buySell as 'Buy' | 'Sell',
      price,
      qty,
      fillTime,
      date: dateStr,
    });
  }

  const dates: string[] = [];
  pairFillsFifo(fills.map(f => ({
    // Pair within the product (MNQ) but keep the contract (MNQM6) on the trade.
    group: f.product,
    symbol: f.symbol,
    side: f.side,
    price: f.price,
    qty: f.qty,
    sortKey: parseTradovateTimestamp(f.fillTime) || parseTradovateTimestamp(f.date),
    timeIso: parseDateString(f.fillTime || f.date),
  })), result, dates);

  if (dates.length > 0) {
    const sorted = dates.sort();
    result.summary.dateRange = { earliest: sorted[0], latest: sorted[sorted.length - 1] };
  }

  result.success = result.trades.length > 0;
  if (!result.success) {
    result.errors.push('No completed trades found. Ensure your Tradovate Orders export contains both opening and closing fills.');
  }
  return result;
}

// ─── Tradovate Trades / Performance Export ─────────────────

// Tradovate's "Trades" (performance) export is a SECOND, unrelated layout to the
// Orders export above: one row per completed round-trip trade, with realized P&L
// already computed. Columns:
//   symbol,_priceFormat,_priceFormatType,_tickSize,buyFillId,sellFillId,qty,
//   buyPrice,sellPrice,pnl,boughtTimestamp,soldTimestamp,duration
// There is no Side column — direction is implied by which leg filled first
// (bought-then-sold = long). P&L is given directly (accounting format like
// "$(400.00)" for losses), so no contract multiplier is needed.
function performanceColumns(headers: string[]) {
  const h = headers.map(x => x.toLowerCase().replace(/\s+/g, ''));
  const pick = (...names: string[]) => names.map(n => h.indexOf(n)).find(i => i >= 0) ?? -1;
  return {
    symbol: pick('symbol', 'contract'),
    qty: pick('pairedqty', 'qty'),
    buyPrice: pick('buyprice'), sellPrice: pick('sellprice'),
    pnl: pick('pnl', 'p/l'),
    bought: pick('boughttimestamp'), sold: pick('soldtimestamp'),
  };
}

function isTradovatePerformanceFormat(headers: string[]): boolean {
  return Object.values(performanceColumns(headers)).every(index => index >= 0);
}

// Parse Tradovate's accounting-style currency: "$(400.00)" → -400, "$1,200.00" →
// 1200, "$800.00" → 800. Losses may appear as parentheses OR a plain minus
// sign ("-$400.00") depending on export locale — honor both.
function parseTradovatePnl(raw: string): number {
  const s = (raw || '').trim();
  const negative = s.includes('(') || s.includes('-');
  const num = parseFloat(s.replace(/[^0-9.]/g, '')) || 0;
  return negative ? -num : num;
}

function parseTradovatePerformance(lines: string[], headers: string[]): CSVParseResult {
  const result: CSVParseResult = {
    success: false, trades: [], errors: [],
    summary: { totalRows: 0, successfulParsed: 0, failed: 0, dateRange: null },
  };

  const col = performanceColumns(headers);

  const dates: string[] = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    result.summary.totalRows++;

    try {
      const fields = parseCSVLine(line);
      const symbol = (fields[col.symbol] || '').trim();
      const qty = Math.abs(parseInt(fields[col.qty] || '', 10) || 0);
      const buyPrice = parseFloat(cleanNumeric(fields[col.buyPrice] || ''));
      const sellPrice = parseFloat(cleanNumeric(fields[col.sellPrice] || ''));
      const pnl = parseTradovatePnl(fields[col.pnl] || '');
      const boughtStr = (fields[col.bought] || '').trim();
      const soldStr = (fields[col.sold] || '').trim();

      if (!symbol || !qty || isNaN(buyPrice) || isNaN(sellPrice)) {
        result.errors.push(`Row ${i + 1}: Missing symbol, quantity, or price`);
        result.summary.failed++;
        continue;
      }

      // Side is implied by which leg executed first: bought-then-sold = long,
      // sold-then-bought = short (sell opened the position, buy covered it).
      const boughtMs = parseTradovateTimestamp(boughtStr);
      const soldMs = parseTradovateTimestamp(soldStr);
      const isLong = boughtMs && soldMs ? boughtMs <= soldMs : true;

      const entryPrice = isLong ? buyPrice : sellPrice;
      const exitPrice = isLong ? sellPrice : buyPrice;
      const entryDate = parseDateString(isLong ? boughtStr : soldStr);
      const exitDate = parseDateString(isLong ? soldStr : boughtStr);
      dates.push(exitDate);

      result.trades.push({
        symbol,
        side: isLong ? 'long' : 'short',
        entryPrice: entryPrice.toFixed(6),
        exitPrice: exitPrice.toFixed(6),
        quantity: qty.toString(),
        pnl: pnl.toFixed(2),
        date: exitDate,
        entryDate,
        exitDate,
      });
      result.summary.successfulParsed++;
    } catch {
      result.errors.push(`Row ${i + 1}: Parse error`);
      result.summary.failed++;
    }
  }

  if (dates.length > 0) {
    const sorted = dates.sort();
    result.summary.dateRange = { earliest: sorted[0], latest: sorted[sorted.length - 1] };
  }
  result.success = result.trades.length > 0;
  if (!result.success) {
    result.errors.push('No completed trades found in the Tradovate performance export');
  }
  return result;
}

// ─── DAS Trader Detection & Parsing ────────────────────────

// DAS Trader (Pro / simulator) exports its Trades window as one EXECUTION per
// row with a single Price column — no entry/exit pair and no P&L:
//   Time,Symbol,Side,Price,Qty,Route,Broker,Account,Type,Cloid,Liq
// Side values are B (buy), S (sell), SS (short sell), BC (buy to cover).
// Daily exports often carry a Time-only clock ("09:31:05") — the trading date
// lives in the FILENAME (e.g. "July20.csv"), so parseCSV threads it through as
// a date hint. Fills must be FIFO-paired into round-trip trades; without this
// the generic path mapped the one Price column to both entry AND exit
// (P/L = 0 on every row).
function isDASTraderFormat(headers: string[]): boolean {
  const h = headers.map(x => x.trim().toLowerCase());
  const hasCore = ['time', 'symbol', 'side', 'price'].every(c => h.includes(c))
    && (h.includes('qty') || h.includes('shares') || h.includes('quantity'));
  if (!hasCore) return false;
  // A single bare "Price" column is the DAS signature — a round-trip export
  // (entry+exit or P&L columns present) must keep using the generic path.
  const hasRoundTrip = h.some(x =>
    x.includes('open price') || x.includes('close price') ||
    x.includes('entry') || x.includes('exit') ||
    x === 'pnl' || x === 'p&l' || x.includes('profit') || x.includes('realized')
  );
  return !hasRoundTrip;
}

// Extract a trading date from a DAS daily-export filename: "July20.csv",
// "Jul 20 2026.csv", "2026-07-20.csv", "07-20-2026.csv". Returns null when the
// name carries no recognizable date.
export function dateFromFileName(fileName: string): { y: number; m: number; d: number } | null {
  const base = (fileName || '').replace(/\.[^.]+$/, '');
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

  const named = base.match(/(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s_-]*(\d{1,2})(?:[\s_,-]*(\d{4}))?/i);
  if (named) {
    const m = MONTHS.indexOf(named[1].toLowerCase()) + 1;
    const d = parseInt(named[2], 10);
    let y = named[3] ? parseInt(named[3], 10) : new Date().getFullYear();
    // No explicit year: a date landing in the future means it was last year
    // (importing "Dec31" in January).
    if (!named[3] && new Date(y, m - 1, d).getTime() > Date.now() + 86400000) y -= 1;
    if (d >= 1 && d <= 31) return { y, m, d };
  }

  const iso = base.match(/(20\d{2})[-_.](\d{1,2})[-_.](\d{1,2})/);
  if (iso) return { y: +iso[1], m: +iso[2], d: +iso[3] };

  const us = base.match(/(\d{1,2})[-_.](\d{1,2})[-_.](20\d{2})/);
  if (us) return { y: +us[3], m: +us[1], d: +us[2] };

  return null;
}

function parseDASTrades(lines: string[], headers: string[], fileName?: string): CSVParseResult {
  const result: CSVParseResult = {
    success: false, trades: [], errors: [],
    summary: { totalRows: 0, successfulParsed: 0, failed: 0, dateRange: null },
  };

  const h = headers.map(x => x.trim().toLowerCase());
  const col = {
    time:   h.indexOf('time'),
    date:   h.indexOf('date'),
    symbol: h.indexOf('symbol'),
    side:   h.indexOf('side'),
    price:  h.indexOf('price'),
    qty:    h.findIndex(x => x === 'qty' || x === 'shares' || x === 'quantity'),
  };

  const hint = fileName ? dateFromFileName(fileName) : null;

  // Resolve a fill's timestamp: full date-times parse directly; a bare clock
  // anchors to the Date column, else the filename date, else today.
  const resolveTime = (timeRaw: string, dateRaw: string): string => {
    const clock = parseClock(timeRaw);
    if (clock) {
      if (dateRaw) {
        const day = parseDateString(dateRaw);
        return `${day.slice(0, 10)}T${String(clock.h).padStart(2, '0')}:${String(clock.m).padStart(2, '0')}:${String(clock.s).padStart(2, '0')}`;
      }
      const base = hint ? new Date(hint.y, hint.m - 1, hint.d) : new Date();
      return formatLocalDateTime(new Date(base.getFullYear(), base.getMonth(), base.getDate(), clock.h, clock.m, clock.s));
    }
    return parseDateString(timeRaw || dateRaw);
  };

  type Fill = { symbol: string; signedQty: number; price: number; time: string };
  const fills: Fill[] = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const fields = parseCSVLine(line);
    if (fields.every(f => !f.trim())) continue;
    result.summary.totalRows++;

    const symbol = (fields[col.symbol] || '').trim().toUpperCase();
    const sideRaw = (fields[col.side] || '').trim().toUpperCase();
    const price = parseFloat(cleanNumeric(fields[col.price] || ''));
    const qty = Math.abs(parseFloat(cleanNumeric(fields[col.qty] || '')) || 0);

    if (!symbol || !sideRaw || !qty || !isFinite(price) || price <= 0) {
      result.errors.push(`Row ${i + 1}: Missing symbol, side, price, or quantity`);
      result.summary.failed++;
      continue;
    }

    // B / BC / Buy add to position; S / SS / Sell / Short reduce it. Direction
    // of each round-trip comes from the net position sign, not the side label.
    const isBuy = sideRaw === 'B' || sideRaw === 'BC' || sideRaw.startsWith('BUY') || sideRaw === 'COVER';
    const isSell = sideRaw === 'S' || sideRaw === 'SS' || sideRaw.startsWith('SELL') || sideRaw.startsWith('SHORT') || sideRaw === 'SHT';
    if (!isBuy && !isSell) {
      result.errors.push(`Row ${i + 1}: Unrecognized side "${sideRaw}"`);
      result.summary.failed++;
      continue;
    }

    fills.push({
      symbol,
      signedQty: isBuy ? qty : -qty,
      price,
      time: resolveTime(
        col.time >= 0 ? (fields[col.time] || '').trim() : '',
        col.date >= 0 ? (fields[col.date] || '').trim() : ''
      ),
    });
  }

  // Chronological order is what makes FIFO pairing correct.
  fills.sort((a, b) => a.time.localeCompare(b.time));

  const groups = new Map<string, Fill[]>();
  for (const f of fills) {
    if (!groups.has(f.symbol)) groups.set(f.symbol, []);
    groups.get(f.symbol)!.push(f);
  }

  const dates: string[] = [];

  for (const [symbol, symbolFills] of groups) {
    // Net-position FIFO, same model as the Tradovate orders parser. DAS is an
    // equities platform: $1 price move on 1 share = $1, no multiplier (and
    // getFuturesMultiplier would prefix-match tickers like SIEB to futures).
    type OpenEntry = { price: number; qty: number; time: string };
    const openQueue: OpenEntry[] = [];
    let position = 0;

    for (const fill of symbolFills) {
      const prevPosition = position;
      const isClosing = prevPosition !== 0 && Math.sign(fill.signedQty) !== Math.sign(prevPosition);

      if (isClosing) {
        const closingQty = Math.min(Math.abs(fill.signedQty), Math.abs(prevPosition));
        const isLong = prevPosition > 0;

        let remaining = closingQty;
        while (remaining > 0 && openQueue.length > 0) {
          const open = openQueue[0];
          const matched = Math.min(remaining, open.qty);
          const pnl = isLong
            ? (fill.price - open.price) * matched
            : (open.price - fill.price) * matched;

          dates.push(fill.time);
          result.trades.push({
            symbol,
            side: isLong ? 'long' : 'short',
            entryPrice: open.price.toFixed(6),
            exitPrice: fill.price.toFixed(6),
            quantity: matched.toString(),
            pnl: pnl.toFixed(2),
            date: fill.time,
            entryDate: open.time,
            exitDate: fill.time,
          });
          result.summary.successfulParsed++;

          remaining -= matched;
          open.qty -= matched;
          if (open.qty <= 0) openQueue.shift();
        }

        // Position flipped through zero: the overflow opens in the new direction.
        const overflow = Math.abs(fill.signedQty) - closingQty;
        if (overflow > 0) {
          openQueue.push({ price: fill.price, qty: overflow, time: fill.time });
        }
      } else {
        openQueue.push({ price: fill.price, qty: Math.abs(fill.signedQty), time: fill.time });
      }

      position = prevPosition + fill.signedQty;
    }

    const unmatched = openQueue.reduce((s, o) => s + o.qty, 0);
    if (unmatched > 0) {
      result.errors.push(`${symbol}: ${unmatched} share(s) still open (no matching close)`);
    }
  }

  if (dates.length > 0) {
    const sorted = dates.sort();
    result.summary.dateRange = { earliest: sorted[0], latest: sorted[sorted.length - 1] };
  }
  result.success = result.trades.length > 0;
  if (!result.success) {
    result.errors.push('No completed trades found. DAS exports need both the opening and closing fills of each trade.');
  }
  return result;
}

// ─── TopStep Detection ───────────────────────────────────────

// Detect if this is a TopStep order-level export
function isTopStepOrderFormat(headers: string[]): boolean {
  const hasExecutePrice = headers.some(h => h.trim().toLowerCase() === 'executeprice');
  const hasPositionDisposition = headers.some(h => h.trim().toLowerCase() === 'positiondisposition');
  const hasStatus = headers.some(h => h.trim().toLowerCase() === 'status');
  return hasExecutePrice && hasPositionDisposition && hasStatus;
}

interface TopStepOrder {
  contractName: string;
  size: number;
  side: string;
  filledAt: string;
  tradeDay: string;
  executePrice: number;
  positionDisposition: string;
}

function parseTopStepTimestamp(ts: string): number {
  const cleaned = ts.replace(/\s*[+-]\d{2}:\d{2}\s*$/, '').trim();
  const match = cleaned.match(/^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2}):(\d{2})$/);
  if (match) {
    const [, mm, dd, yyyy, hh, min, ss] = match;
    return new Date(+yyyy, +mm - 1, +dd, +hh, +min, +ss).getTime();
  }
  return new Date(cleaned).getTime() || 0;
}

function parseTopStepOrders(lines: string[], headers: string[]): CSVParseResult {
  const result: CSVParseResult = {
    success: false,
    trades: [],
    errors: [],
    summary: {
      totalRows: 0,
      successfulParsed: 0,
      failed: 0,
      dateRange: null
    }
  };

  // Find TopStep column indices
  const col = {
    contractName: headers.findIndex(h => h.trim().toLowerCase() === 'contractname'),
    status: headers.findIndex(h => h.trim().toLowerCase() === 'status'),
    size: headers.findIndex(h => h.trim().toLowerCase() === 'size'),
    side: headers.findIndex(h => h.trim().toLowerCase() === 'side'),
    filledAt: headers.findIndex(h => h.trim().toLowerCase() === 'filledat'),
    tradeDay: headers.findIndex(h => h.trim().toLowerCase() === 'tradeday'),
    executePrice: headers.findIndex(h => h.trim().toLowerCase() === 'executeprice'),
    positionDisposition: headers.findIndex(h => h.trim().toLowerCase() === 'positiondisposition'),
  };

  // Parse all filled orders
  const orders: TopStepOrder[] = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    result.summary.totalRows++;

    const fields = parseCSVLine(line);
    const status = fields[col.status]?.trim();

    // Skip non-filled orders (cancelled, rejected, etc.)
    if (status !== 'Filled') continue;

    const executePrice = parseFloat(cleanNumeric(fields[col.executePrice] || ''));
    if (!executePrice || isNaN(executePrice)) {
      result.errors.push(`Row ${i + 1}: Filled order with no execute price`);
      result.summary.failed++;
      continue;
    }

    const disposition = fields[col.positionDisposition]?.trim();
    if (disposition !== 'Opening' && disposition !== 'Closing') {
      result.errors.push(`Row ${i + 1}: Unknown position disposition "${disposition}"`);
      result.summary.failed++;
      continue;
    }

    orders.push({
      contractName: fields[col.contractName]?.trim() || '',
      size: parseInt(fields[col.size]) || 0,
      side: fields[col.side]?.trim() || '',
      filledAt: fields[col.filledAt]?.trim() || '',
      tradeDay: fields[col.tradeDay]?.trim() || '',
      executePrice,
      positionDisposition: disposition,
    });
  }

  // Sort by filledAt timestamp
  orders.sort((a, b) => {
    const timeA = parseTopStepTimestamp(a.filledAt);
    const timeB = parseTopStepTimestamp(b.filledAt);
    return timeA - timeB;
  });

  // Group by contract name
  const groups = new Map<string, TopStepOrder[]>();
  for (const order of orders) {
    if (!groups.has(order.contractName)) groups.set(order.contractName, []);
    groups.get(order.contractName)!.push(order);
  }

  // Pair opening orders with closing orders (FIFO) within each contract
  // Separate queues by side: Bid(Buy) openings close with Ask(Sell) closings and vice versa
  const dates: string[] = [];

  for (const [, contractOrders] of groups) {
    type OpenEntry = { size: number; price: number; side: string; time: string; tradeDay: string };
    const bidOpenQueue: OpenEntry[] = []; // Buy/Bid openings (longs)
    const askOpenQueue: OpenEntry[] = []; // Sell/Ask openings (shorts)

    for (const order of contractOrders) {
      if (order.positionDisposition === 'Opening') {
        const entry: OpenEntry = {
          size: order.size,
          price: order.executePrice,
          side: order.side,
          time: order.filledAt,
          tradeDay: order.tradeDay,
        };
        if (order.side.toLowerCase() === 'bid') {
          bidOpenQueue.push(entry);
        } else {
          askOpenQueue.push(entry);
        }
      } else {
        // Closing order — match against the OPPOSITE side's open queue
        // Sell/Ask closing → closes a long (bid open queue)
        // Buy/Bid closing → closes a short (ask open queue)
        const isClosingSell = order.side.toLowerCase() === 'ask';
        const openQueue = isClosingSell ? bidOpenQueue : askOpenQueue;
        const isLong = isClosingSell; // Sell close = was long; Buy close = was short

        // Emit one trade per opening fill (matches how TopStep counts trades)
        let remainingSize = order.size;
        const exitPrice = order.executePrice;
        const multiplier = getFuturesMultiplier(order.contractName);

        while (remainingSize > 0 && openQueue.length > 0) {
          const open = openQueue[0];
          const matched = Math.min(remainingSize, open.size);

          const pnlRaw = isLong
            ? (exitPrice - open.price) * matched * multiplier
            : (open.price - exitPrice) * matched * multiplier;

          const entryDateStr = parseDateString(open.time || open.tradeDay);
          const exitDateStr = parseDateString(order.filledAt || order.tradeDay);
          const tradeDate = exitDateStr;
          dates.push(tradeDate);

          result.trades.push({
            symbol: order.contractName,
            side: isLong ? 'long' : 'short',
            entryPrice: open.price.toFixed(6),
            exitPrice: exitPrice.toFixed(6),
            quantity: matched.toString(),
            pnl: pnlRaw.toFixed(2),
            date: tradeDate,
            entryDate: entryDateStr,
            exitDate: exitDateStr,
          });
          result.summary.successfulParsed++;

          remainingSize -= matched;
          open.size -= matched;

          if (open.size <= 0) {
            openQueue.shift();
          }
        }

        if (remainingSize > 0) {
          result.errors.push(
            `${order.contractName}: Closing order for ${order.size} contracts but only ${order.size - remainingSize} were matched to open positions`
          );
        }
      }
    }

    // Warn about unmatched opening orders
    const totalUnmatched = bidOpenQueue.reduce((sum, o) => sum + o.size, 0)
      + askOpenQueue.reduce((sum, o) => sum + o.size, 0);
    if (totalUnmatched > 0) {
      result.errors.push(
        `${contractOrders[0].contractName}: ${totalUnmatched} opening contract(s) had no matching close — position may still be open`
      );
    }
  }

  // Calculate date range
  if (dates.length > 0) {
    const sortedDates = dates.sort();
    result.summary.dateRange = {
      earliest: sortedDates[0],
      latest: sortedDates[sortedDates.length - 1]
    };
  }

  result.success = result.trades.length > 0;

  if (result.trades.length === 0) {
    result.errors.push('No completed trades were found (need matching opening + closing orders)');
  }

  return result;
}

// ─── MT5 / IC Markets Deal-History Detection & Parsing ───────

// MetaTrader 5 "Position history" exports (IC Markets, Pepperstone, etc.) are
// shaped unlike a one-row-per-trade CSV:
//   • 2 preamble rows ("Report", "Name: ... Produced At: ...") sit ABOVE the
//     real "Symbol,...,Profit" header, so lines[0] is not the header.
//   • Each closed position spans TWO rows keyed by a shared Position id: an
//     opening leg (Trade Buy In / Trade Sell In) and a closing leg
//     (Trade Sell Out / Trade Buy Out). Partial closes add more legs.
//   • Entry AND exit prices both live in the single "Open Price" column — there
//     is no separate close-price column, and no long/short side column.
//   • Profit appears only on the closing leg(s).
// We must group by Position, pair the legs, and synthesize a completed trade.

// MT5 timestamps are "M/D/YYYY h:mm:ss AM/PM" — parseDateString has no AM/PM
// handling and would collapse every PM into the AM hour, scrambling leg order.
function parseMT5DateTime(s: string): string {
  if (!s) return formatLocalDateTime(new Date());
  const str = s.trim();
  const m = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})\s*(AM|PM)?$/i);
  if (m) {
    const a = parseInt(m[1], 10);
    const b = parseInt(m[2], 10);
    const year = parseInt(m[3], 10);
    // Same DD/MM vs MM/DD disambiguation as parseDateString (US default).
    let month: number, day: number;
    if (b > 12) { month = a - 1; day = b; }
    else if (a > 12) { month = b - 1; day = a; }
    else { month = a - 1; day = b; }
    let hour = parseInt(m[4], 10);
    const ap = (m[7] || '').toUpperCase();
    if (ap === 'PM' && hour < 12) hour += 12;
    if (ap === 'AM' && hour === 12) hour = 0;
    const date = new Date(year, month, day, hour, parseInt(m[5], 10), parseInt(m[6], 10));
    if (!isNaN(date.getTime())) return formatLocalDateTime(date);
  }
  return parseDateString(str);
}

// Scan the first rows for the real MT5 header (it sits below preamble rows).
function findMT5HeaderRow(lines: string[]): number {
  const limit = Math.min(lines.length, 15);
  for (let i = 0; i < limit; i++) {
    const cells = parseCSVLine(lines[i]).map(c => c.trim().toLowerCase());
    if (
      cells.includes('position') &&
      cells.includes('transaction type') &&
      cells.some(c => c === 'open price' || c === 'price') &&
      cells.includes('profit')
    ) {
      return i;
    }
  }
  return -1;
}

function isMT5DealHistory(lines: string[]): boolean {
  return findMT5HeaderRow(lines) !== -1;
}

function parseMT5DealHistory(lines: string[], headerRow: number): CSVParseResult {
  const result: CSVParseResult = {
    success: false, trades: [], errors: [],
    summary: { totalRows: 0, successfulParsed: 0, failed: 0, dateRange: null },
  };

  const headers = parseCSVLine(lines[headerRow]).map(h => h.trim().toLowerCase());
  const col = {
    symbol:     headers.indexOf('symbol'),
    position:   headers.indexOf('position'),
    dateTime:   headers.findIndex(h => h === 'date time' || h === 'datetime' || h === 'time'),
    txType:     headers.findIndex(h => h === 'transaction type' || h === 'type'),
    lots:       headers.findIndex(h => h === 'trade volume lots' || h === 'volume' || h === 'lots'),
    price:      headers.findIndex(h => h === 'open price' || h === 'price'),
    profit:     headers.indexOf('profit'),
    commission: headers.findIndex(h => h === 'commission' || h === 'commissions'),
    swap:       headers.indexOf('swap'),
  };

  type Leg = {
    isOpen: boolean; isBuy: boolean; price: number; lots: number;
    profit: number; commission: number; swap: number; time: string;
  };
  const groups = new Map<string, { symbol: string; legs: Leg[] }>();

  for (let i = headerRow + 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    result.summary.totalRows++;

    try {
      const fields = parseCSVLine(line);
      const positionId = col.position >= 0 ? (fields[col.position] || '').trim() : '';
      const symbol = col.symbol >= 0 ? (fields[col.symbol] || '').trim() : '';
      const txType = (col.txType >= 0 ? fields[col.txType] || '' : '').trim().toLowerCase();

      if (!positionId || !symbol || !txType) {
        result.errors.push(`Row ${i + 1}: Missing position id, symbol, or transaction type`);
        result.summary.failed++;
        continue;
      }

      // "trade buy in" / "trade sell out" → last word is in/out, buy/sell anywhere.
      const isOpen = /\bin$/.test(txType);
      const isBuy = /buy/.test(txType);
      const leg: Leg = {
        isOpen,
        isBuy,
        price:      col.price >= 0 ? parseFloat(cleanNumeric(fields[col.price] || '')) || 0 : 0,
        lots:       col.lots >= 0 ? Math.abs(parseFloat(cleanNumeric(fields[col.lots] || '')) || 0) : 0,
        profit:     col.profit >= 0 ? parseCurrency(fields[col.profit] || '0') : 0,
        commission: col.commission >= 0 ? parseCurrency(fields[col.commission] || '0') : 0,
        swap:       col.swap >= 0 ? parseCurrency(fields[col.swap] || '0') : 0,
        time:       col.dateTime >= 0 ? parseMT5DateTime(fields[col.dateTime] || '') : '',
      };

      if (!groups.has(positionId)) groups.set(positionId, { symbol, legs: [] });
      groups.get(positionId)!.legs.push(leg);
    } catch {
      result.errors.push(`Row ${i + 1}: Parse error`);
      result.summary.failed++;
    }
  }

  const dates: string[] = [];

  for (const [positionId, { symbol, legs }] of groups) {
    const opens = legs.filter(l => l.isOpen);
    const closes = legs.filter(l => !l.isOpen);

    if (!opens.length || !closes.length) {
      result.errors.push(`Position ${positionId} (${symbol}): still open or missing a leg — skipped`);
      result.summary.failed++;
      continue;
    }

    const openLots = opens.reduce((s, l) => s + l.lots, 0);
    const closeLots = closes.reduce((s, l) => s + l.lots, 0);
    const wAvg = (ls: Leg[], total: number) =>
      total > 0 ? ls.reduce((s, l) => s + l.price * l.lots, 0) / total : (ls[0]?.price || 0);

    const entryPrice = wAvg(opens, openLots);
    const exitPrice = wAvg(closes, closeLots);
    const side: 'long' | 'short' = opens[0].isBuy ? 'long' : 'short';
    const pnl = legs.reduce((s, l) => s + l.profit, 0);
    const commission = legs.reduce((s, l) => s + l.commission, 0);
    const swap = legs.reduce((s, l) => s + l.swap, 0);

    const openTimes = opens.map(l => l.time).filter(Boolean).sort();
    const closeTimes = closes.map(l => l.time).filter(Boolean).sort();
    const entryDate = openTimes[0] || formatLocalDateTime(new Date());
    const exitDate = closeTimes[closeTimes.length - 1] || entryDate;
    dates.push(exitDate);

    result.trades.push({
      symbol,
      side,
      entryPrice: entryPrice.toFixed(6),
      exitPrice: exitPrice.toFixed(6),
      quantity: (openLots || closeLots).toString(),
      pnl: pnl.toFixed(2),
      date: exitDate,
      entryDate,
      exitDate,
      commission: commission ? Math.abs(commission).toString() : undefined,
      fees: swap ? Math.abs(swap).toString() : undefined,
    });
    result.summary.successfulParsed++;
  }

  if (dates.length > 0) {
    const sorted = dates.sort();
    result.summary.dateRange = { earliest: sorted[0], latest: sorted[sorted.length - 1] };
  }
  result.success = result.trades.length > 0;
  if (!result.success) {
    result.errors.push('No completed positions found in the MT5 position-history export');
  }
  return result;
}

// A cell looks like DATA (not a header label) when it's a pure number/currency
// or a date/time. Header cells are textual labels. Used to tell a header row
// apart from a data row when no column names are recognizable.
function looksLikeData(cell: string): boolean {
  const s = cell.trim();
  if (!s) return false;
  // number / currency / percentage, incl. accounting negatives like "$(400.00)"
  if (/^[-+]?[$£€¥₹]?\s?\(?[\d,]+(\.\d+)?\)?%?$/.test(s)) return true;
  // date or date-time: 2025-08-28, 6/10/26, 06/10/2026 16:00:05, optional AM/PM
  if (/^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}([ T]\d{1,2}:\d{2}(:\d{2})?\s?([AP]M)?)?$/i.test(s)) return true;
  return false;
}

// Fraction of a row's non-empty cells that are textual labels (vs numbers/dates).
// A header row scores high; a data row scores low. -1 = too few cells to judge.
function headerLikeness(cells: string[]): number {
  const nonEmpty = cells.filter(c => c.trim());
  if (nonEmpty.length < 2) return -1;
  const textCells = nonEmpty.filter(c => !looksLikeData(c));
  return textCells.length / nonEmpty.length;
}

// Locate the header row, skipping any preamble/title rows above it. Three passes,
// most reliable first:
//   0. Precise broker detectors — they require exact column-name sets a data row
//      can't satisfy, so they pin the true header even for formats with no
//      symbol/price-named column (e.g. Tradovate Orders/Performance exports).
//   1. Generic symbol + price/P&L name heuristic.
//   2. Structural fallback — pick the most header-like row (mostly textual cells)
//      so even an unknown format surfaces real column names to the mapping dialog
//      instead of a data row. Falls back to row 0.
function findStandardHeaderRow(lines: string[], delimiter: string): number {
  const limit = Math.min(lines.length, 15);

  // Pass 0: precise broker detectors.
  for (let i = 0; i < limit; i++) {
    const headers = parseCSVLine(lines[i], delimiter);
    if (headers.filter(h => h.trim()).length < 2) continue;
    if (
      isIBKRClosedPositions(headers) || isIBKRTradesFormat(headers) ||
      isTopStepOrderFormat(headers) || isTradovateFormat(headers) ||
      isTradovatePerformanceFormat(headers) || isDASTraderFormat(headers) ||
      isNinjaTraderExecutions(headers)
    ) return i;
  }

  // Pass 1: generic name heuristic.
  for (let i = 0; i < limit; i++) {
    const headers = parseCSVLine(lines[i], delimiter);
    if (headers.filter(h => h.trim()).length < 2) continue;
    const hasSymbol = findColumnIndex(headers, COLUMN_MAPPINGS.standard.symbol) !== -1;
    const hasPriceOrPnl =
      findColumnIndex(headers, COLUMN_MAPPINGS.standard.openPrice) !== -1 ||
      findColumnIndex(headers, COLUMN_MAPPINGS.standard.pnl) !== -1;
    if (hasSymbol && hasPriceOrPnl) return i;
  }

  // Pass 2: structural fallback (earliest row wins ties).
  let bestRow = 0, bestScore = -1;
  for (let i = 0; i < limit; i++) {
    const score = headerLikeness(parseCSVLine(lines[i], delimiter));
    if (score > bestScore) { bestScore = score; bestRow = i; }
  }
  return bestRow;
}

// NinjaTrader's grid trade exports (e.g. "Grid Trade Tab") carry a "Market pos."
// column and a "Profit" that is ALREADY net of commissions. We flag such rows so
// the importer doesn't subtract the Commission column a second time.
function isNinjaTraderGrid(headers: string[]): boolean {
  const h = headers.map(x => x.trim().toLowerCase());
  const hasMarketPos = h.some(x => x === 'market pos.' || x === 'market position');
  const hasProfit = h.includes('profit');
  const hasCommission = h.some(x => x === 'commission' || x === 'commissions');
  return hasMarketPos && hasProfit && hasCommission;
}

// A P&L column labelled "Net" (Net P/L, Net P&L, Net PnL, Net Profit) is already
// after commissions by definition. Treating it as gross subtracted the file's
// Commission column a second time, so imported totals came in below the file's.
export function isNetPnlHeader(header: string | undefined): boolean {
  const h = (header || '').trim().toLowerCase();
  return /\bnets?\b/.test(h) && !/\bgross\b/.test(h);
}

// Wrong-file detection: people upload open-position snapshots, account
// statements, or order histories — files that can never map to closed trades
// because the required columns (close price, realized P&L) don't exist in
// them. Only consulted after parsing has already failed, so a match means
// "wrong export type", not "unrecognized format".
export type NonTradeExportKind = 'open-positions' | 'account-statement' | 'order-history' | 'daily-summary' | 'cash-history';

export const NON_TRADE_EXPORT_MESSAGES: Record<NonTradeExportKind, string> = {
  'open-positions': 'This file looks like a snapshot of your open positions — it has no closing prices or final profit. In your broker, export your closed trades (sometimes called trade history or realized P&L) and import that instead.',
  'account-statement': 'This file looks like an account statement — deposits, withdrawals and balances, not trades. In your broker, export your closed trades (sometimes called trade history) and import that instead.',
  'order-history': 'This file looks like a list of individual orders, not completed trades. In your broker, export your closed trades or trade history report and import that instead.',
  'daily-summary': 'This file is a daily account summary. It has one total per day and no individual trades. Export your list of trades instead. In Tradovate that is the Orders or Performance report.',
  'cash-history': 'This file is a cash history. It lists money moving in and out of the account, not trades. Export your list of trades instead. In Tradovate that is the Orders or Performance report.',
};

export function detectNonTradeExport(headers: string[]): NonTradeExportKind | null {
  const h = headers.map(x => x.trim().toLowerCase());
  const anyCol = (...terms: string[]) => terms.some(t => h.some(col => col.includes(t)));

  // Tradovate's Cash History report: one row per balance change. Its "Contract"
  // column would otherwise pass for an instrument below.
  if (anyCol('cash change type')) return 'cash-history';

  // Tradovate's Account Summary report: one row per DAY ("Total Realized PNL").
  // Checked before the realized-result rule, which it would otherwise satisfy
  // and send the user to a column mapping that can never work.
  const hasDailyTotal = h.some(col => col.startsWith('total ') && (col.includes('pnl') || col.includes('p&l') || col.includes('p/l')));
  if (hasDailyTotal && !anyCol('symbol', 'instrument', 'ticker', 'contract', 'product', 'side', 'price')) {
    return 'daily-summary';
  }

  // A realized-result column means the file is the right kind and just needs
  // column mapping — never steer those users away.
  const hasRealizedResult = h.some(col =>
    (col.includes('pnl') || col.includes('p&l') || col.includes('p/l') ||
     col.includes('profit') || col.includes('realized') || col.includes('realised') ||
     col.includes('gain')) &&
    !col.includes('unrealized') && !col.includes('unrealised')
  );
  if (hasRealizedResult) return null;

  if (anyCol('unrealized', 'unrealised', 'market value', 'current price', 'last price')) {
    return 'open-positions';
  }

  const statementSignals = ['balance', 'deposit', 'withdrawal', 'credit', 'debit']
    .filter(t => h.some(col => col.includes(t))).length;
  const hasInstrument = anyCol('symbol', 'instrument', 'ticker', 'contract', 'market');
  if (statementSignals >= 2 && !hasInstrument) return 'account-statement';

  if (anyCol('time in force', 'order status', 'order state') ||
      (anyCol('status') && anyCol('limit price', 'stop price', 'order type'))) {
    return 'order-history';
  }

  return null;
}

// ─── Generic orders-history export (TopstepX web "Orders history.csv" etc.) ──
//
// One row per ORDER with a single generic price column and no P&L column.
// Structurally this can never be column-mapped into round-trip trades — each
// row is half a trade — so route it to FIFO buy/sell pairing like the other
// order exports. The detector is deliberately narrow: a lone "price"-style
// column, a side column, and NO pnl/entry/exit columns.
function isGenericOrdersFormat(headers: string[]): boolean {
  const h = headers.map(x => x.trim().toLowerCase());
  const hasPrice = h.some(x => x === 'price' || x === 'fill price' || x === 'fillprice' || x === 'avg price' || x === 'average price' || x === 'avg fill price');
  const hasSide = h.some(x => x === 'side' || x === 'b/s' || x === 'buy/sell' || x === 'buysell');
  const hasQty = h.some(x => x === 'qty' || x === 'quantity' || x === 'size' || x === 'filled qty' || x === 'filledqty');
  const hasSymbol = h.some(x => x === 'symbol' || x === 'contract' || x === 'contractname' || x === 'instrument' || x === 'product');
  const hasTime = h.some(x => x === 'timestamp' || x === 'time' || x === 'date' || x === 'fill time' || x === 'filled at' || x === 'filledat' || x === 'placed time' || x === 'update time' || x === 'updated at');
  const hasPnl = h.some(x => x.includes('pnl') || x.includes('p&l') || x.includes('p/l') || (x.includes('profit') && x !== 'take profit') || x.includes('realized'));
  const hasEntryExit = h.some(x => x.includes('open price') || x.includes('close price') || x.includes('entry') || x.includes('exit') || x.includes('buyprice') || x.includes('sellprice'));
  return hasPrice && hasSide && hasQty && hasSymbol && hasTime && !hasPnl && !hasEntryExit;
}

function parseGenericOrders(lines: string[], headers: string[]): CSVParseResult {
  const result: CSVParseResult = {
    success: false,
    trades: [],
    errors: [],
    summary: { totalRows: 0, successfulParsed: 0, failed: 0, dateRange: null },
  };

  const h = headers.map(x => x.trim().toLowerCase());
  const col = {
    price:  h.findIndex(x => x === 'price' || x === 'fill price' || x === 'fillprice' || x === 'avg price' || x === 'average price' || x === 'avg fill price'),
    side:   h.findIndex(x => x === 'side' || x === 'b/s' || x === 'buy/sell' || x === 'buysell'),
    qty:    ['filled qty', 'filledqty', 'qty', 'quantity', 'size'].map(name => h.indexOf(name)).find(index => index >= 0) ?? -1,
    symbol: h.findIndex(x => x === 'symbol' || x === 'contract' || x === 'contractname' || x === 'instrument' || x === 'product'),
    time:   h.findIndex(x => x === 'timestamp' || x === 'fill time' || x === 'filled at' || x === 'filledat' || x === 'time' || x === 'date' || x === 'placed time' || x === 'update time' || x === 'updated at'),
    status: h.findIndex(x => x === 'status'),
  };

  const DEAD_STATUSES = new Set(['cancelled', 'canceled', 'rejected', 'expired', 'working', 'pending', 'open']);

  type OrderFill = { time: number; raw: string; symbol: string; side: 'Buy' | 'Sell'; qty: number; price: number };
  const fills: OrderFill[] = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    result.summary.totalRows++;

    const fields = parseCSVLine(line);
    const status = col.status >= 0 ? (fields[col.status] || '').trim().toLowerCase() : '';
    if (status && DEAD_STATUSES.has(status)) continue;

    const symbol = (fields[col.symbol] || '').trim();
    const sideRaw = (fields[col.side] || '').trim().toLowerCase();
    const qty = Math.abs(parseFloat(cleanNumeric(fields[col.qty] || '')) || 0);
    const price = parseFloat(cleanNumeric(fields[col.price] || ''));
    const raw = (fields[col.time] || '').trim();
    const time = parseTradovateTimestamp(raw);

    if (!symbol || !qty || !isFinite(price) || price <= 0) {
      result.errors.push(`Row ${i + 1}: Missing symbol, quantity, or price`);
      result.summary.failed++;
      continue;
    }
    const side: 'Buy' | 'Sell' | null =
      sideRaw.startsWith('b') ? 'Buy' : sideRaw.startsWith('s') ? 'Sell' : null;
    if (!side) {
      result.errors.push(`Row ${i + 1}: Unrecognized side "${sideRaw}"`);
      result.summary.failed++;
      continue;
    }
    fills.push({ time, raw, symbol, side, qty, price });
  }

  const dates: string[] = [];
  pairFillsFifo(fills.map(f => ({
    group: f.symbol,
    symbol: f.symbol,
    side: f.side,
    price: f.price,
    qty: f.qty,
    sortKey: f.time,
    timeIso: parseDateString(f.raw),
  })), result, dates);

  if (dates.length > 0) {
    const sorted = dates.sort();
    result.summary.dateRange = { earliest: sorted[0], latest: sorted[sorted.length - 1] };
  }
  result.success = result.trades.length > 0;
  if (!result.success) {
    result.errors.push(
      'This looks like an orders-history export (one row per order, no P&L column), but no completed round-trip trades could be paired from it. ' +
      'Export a trades or performance report from your platform instead.'
    );
  }
  return result;
}

export function parseCSV(csvContent: string, options?: { dayFirst?: boolean; fileName?: string }): CSVParseResult {
  return flagFutureTrades(parseCSVCore(csvContent, options));
}

function parseCSVCore(csvContent: string, options?: { dayFirst?: boolean; fileName?: string }): CSVParseResult {
  // Strip BOM character that some exports (e.g. Topstep) include
  csvContent = csvContent.replace(/^\uFEFF/, '');

  const result: CSVParseResult = {
    success: false,
    trades: [],
    errors: [],
    summary: {
      totalRows: 0,
      successfulParsed: 0,
      failed: 0,
      dateRange: null
    }
  };

  try {
    const rawLines = splitLines(csvContent);
    if (rawLines.length < 2) {
      result.errors.push('CSV file must contain at least a header row and one data row');
      return result;
    }

    // MT5 / IC Markets position-history: header sits below preamble rows and the
    // layout is two legs per position, so detect it before anything else.
    const mt5HeaderRow = findMT5HeaderRow(rawLines);
    if (mt5HeaderRow !== -1) {
      return parseMT5DealHistory(rawLines, mt5HeaderRow);
    }

    // Sniff the delimiter (comma / semicolon / tab) and whether numbers use a
    // decimal comma (European exports). Then skip any preamble rows.
    const delimiter = detectDelimiter(rawLines);
    const headerRow = findStandardHeaderRow(rawLines, delimiter);
    const lines = rawLines.slice(headerRow);
    const decimalComma = detectDecimalComma(lines.slice(1), delimiter);

    const headers = parseCSVLine(lines[0], delimiter);

    // Garbage guard: a single detected column means we couldn't understand the
    // file's structure. Fail loudly instead of importing one-field junk as trades.
    if (headers.filter(h => h.trim()).length < 2) {
      result.errors.push('Could not detect columns \u2014 the file may use an unsupported delimiter or format.');
      return result;
    }

    // NinjaTrader exports follow the machine locale, so this one runs for any
    // delimiter and decimal style.
    if (isNinjaTraderExecutions(headers)) return parseNinjaTraderExecutions(lines, headers, delimiter, decimalComma);

    // Broker-specific detectors are comma-delimited US formats.
    if (delimiter === ',') {
      if (isIBKRClosedPositions(headers)) return parseIBKRClosedPositions(lines, headers);
      if (isIBKRTradesFormat(headers)) return parseIBKRTrades(lines, headers);
      if (isTopStepOrderFormat(headers)) return parseTopStepOrders(lines, headers);
      if (isTradovateFormat(headers)) return parseTradovateOrders(lines, headers);
      if (isTradovatePerformanceFormat(headers)) return parseTradovatePerformance(lines, headers);
      if (isDASTraderFormat(headers)) return parseDASTrades(lines, headers, options?.fileName);
      // Last among the specific detectors: per-order exports (e.g. TopstepX's
      // web "Orders history.csv") that would otherwise fall through to the
      // mapping dialog, where they can only ever be mapped wrongly.
      if (isGenericOrdersFormat(headers)) return parseGenericOrders(lines, headers);
    }

    // Find column indices
    const columnIndices = {
      symbol: findColumnIndex(headers, COLUMN_MAPPINGS.standard.symbol),
      side: findColumnIndex(headers, COLUMN_MAPPINGS.standard.side),
      openPrice: findColumnIndex(headers, COLUMN_MAPPINGS.standard.openPrice),
      closePrice: findColumnIndex(headers, COLUMN_MAPPINGS.standard.closePrice),
      quantity: findColumnIndex(headers, COLUMN_MAPPINGS.standard.quantity),
      pnl: findColumnIndex(headers, COLUMN_MAPPINGS.standard.pnl),
      openTime: findColumnIndex(headers, COLUMN_MAPPINGS.standard.openTime),
      closeTime: findColumnIndex(headers, COLUMN_MAPPINGS.standard.closeTime),
      commission: findColumnIndex(headers, COLUMN_MAPPINGS.standard.commission),
      fees: findColumnIndex(headers, COLUMN_MAPPINGS.standard.fees),
    };

    // NinjaTrader's "Profit" and any "Net ..." P&L column are already net of
    // commissions — flag them so the importer doesn't double-subtract costs.
    const pnlIsNet = isNinjaTraderGrid(headers) || isNetPnlHeader(headers[columnIndices.pnl]);

    // Validate required columns. Without a Buy/Sell column the side still follows
    // from the prices and the P&L, so only demand it when one of those is missing.
    const canInferSide = columnIndices.openPrice !== -1 && columnIndices.closePrice !== -1 && columnIndices.pnl !== -1;
    const requiredColumns = ['symbol', ...(canInferSide ? [] : ['side']), 'openPrice', 'closePrice', 'quantity', 'pnl'];
    const missingColumns = requiredColumns.filter(col => columnIndices[col as keyof typeof columnIndices] === -1);

    if (missingColumns.length > 0) {
      const wrongFile = detectNonTradeExport(headers);
      if (wrongFile) result.errors.push(NON_TRADE_EXPORT_MESSAGES[wrongFile]);
      result.errors.push(`Missing required columns: ${missingColumns.join(', ')}`);
      result.errors.push(`Available columns: ${headers.join(', ')}`);
      return result;
    }

    // Decide DD/MM vs MM/DD for the whole file: explicit option wins, otherwise
    // infer from every date value, otherwise fall back to MM/DD (US default).
    let dayFirst = options?.dayFirst;
    if (dayFirst === undefined) {
      const dateCol = columnIndices.openTime !== -1 ? columnIndices.openTime : columnIndices.closeTime;
      if (dateCol !== -1) {
        const samples: string[] = [];
        for (let i = 1; i < lines.length; i++) {
          if (!lines[i].trim()) continue;
          const f = parseCSVLine(lines[i], delimiter);
          if (f[dateCol]) samples.push(f[dateCol]);
        }
        dayFirst = detectDayFirst(samples) ?? resolveAmbiguousDayFirst(samples);
      }
    }

    // Parse data rows
    const dates: string[] = [];

    for (let i = 1; i < lines.length; i++) {
      if (!lines[i].trim()) continue;

      try {
        const fields = parseCSVLine(lines[i], delimiter);

        // Skip trailing separator rows (all cells empty, e.g. ",,,,,,") that some
        // exports (NinjaTrader) append — they aren't failed trades.
        if (fields.every(f => !f.trim())) continue;
        result.summary.totalRows++;

        if (fields.length < headers.length) {
          result.errors.push(`Row ${i + 1}: Insufficient columns (${fields.length} vs ${headers.length} expected)`);
          result.summary.failed++;
          continue;
        }

        // Extract data
        const symbol = fields[columnIndices.symbol] || '';
        const openPrice = fields[columnIndices.openPrice] || '';
        const closePrice = fields[columnIndices.closePrice] || '';
        const quantity = fields[columnIndices.quantity] || '';
        const pnl = fields[columnIndices.pnl] || '';
        const side = columnIndices.side !== -1
          ? fields[columnIndices.side] || ''
          : inferSide(openPrice, closePrice, pnl, decimalComma);

        // Use open time if available, otherwise close time, otherwise current date
        const openTimeField = columnIndices.openTime !== -1 ? fields[columnIndices.openTime] : '';
        const closeTimeField = columnIndices.closeTime !== -1 ? fields[columnIndices.closeTime] : '';
        const commissionField = columnIndices.commission !== -1 ? fields[columnIndices.commission] : '';
        const feesField = columnIndices.fees !== -1 ? fields[columnIndices.fees] : '';
        const dateField = openTimeField || closeTimeField;

        // Validate required fields
        if (!symbol || !side || !openPrice || !closePrice) {
          result.errors.push(`Row ${i + 1}: Missing required data (symbol: ${symbol}, side: ${side}, openPrice: ${openPrice}, closePrice: ${closePrice})`);
          result.summary.failed++;
          continue;
        }

        // Garbage guard: prices must parse to finite, positive numbers. Catches
        // mis-delimited rows that would otherwise import as entry=exit=NaN/0.
        const entryNum = parseFloat(cleanNumeric(openPrice, decimalComma));
        const exitNum = parseFloat(cleanNumeric(closePrice, decimalComma));
        if (!isFinite(entryNum) || !isFinite(exitNum) || entryNum <= 0 || exitNum <= 0) {
          result.errors.push(`Row ${i + 1}: Invalid price (entry: ${openPrice}, exit: ${closePrice})`);
          result.summary.failed++;
          continue;
        }

        const parsedDate = parseDateString(dateField, dayFirst);
        const entryDate = openTimeField ? parseDateString(openTimeField, dayFirst) : parsedDate;
        const exitDate = closeTimeField ? parseDateString(closeTimeField, dayFirst) : parsedDate;
        dates.push(parsedDate);

        const trade: ParsedTrade = {
          symbol: symbol.trim(),
          side: normalizeSide(side),
          entryPrice: cleanNumeric(openPrice, decimalComma),
          exitPrice: cleanNumeric(closePrice, decimalComma),
          quantity: cleanNumeric(quantity, decimalComma) || '1',
          pnl: parseCurrency(pnl, decimalComma).toString(),
          date: parsedDate,
          entryDate,
          exitDate,
          commission: commissionField ? Math.abs(parseCurrency(commissionField, decimalComma)).toString() : undefined,
          fees: feesField ? Math.abs(parseCurrency(feesField, decimalComma)).toString() : undefined,
          pnlIsNet: pnlIsNet || undefined,
        };

        result.trades.push(trade);
        result.summary.successfulParsed++;

      } catch (error) {
        result.errors.push(`Row ${i + 1}: Parse error - ${error instanceof Error ? error.message : 'Unknown error'}`);
        result.summary.failed++;
      }
    }

    // Calculate date range
    if (dates.length > 0) {
      const sortedDates = dates.sort();
      result.summary.dateRange = {
        earliest: sortedDates[0],
        latest: sortedDates[sortedDates.length - 1]
      };
    }

    result.success = result.trades.length > 0;

    if (result.trades.length === 0) {
      result.errors.push('No valid trades were parsed from the CSV file');
    }

  } catch (error) {
    result.errors.push(`General parsing error: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }

  return result;
}

// A recognisable export with a header row and no trade rows — e.g. a Topstep
// "Trades" export for an account or date range that has no trades yet. The
// format is fine, so the column mapper is the wrong answer; tell the user.
export function isEmptyExport(csvContent: string): boolean {
  return parseCSVHeaders(csvContent).length > 1 && parseCSVSample(csvContent, 1).length === 0;
}

export function parseCSVHeaders(csvContent: string): string[] {
  const cleaned = csvContent.replace(/^\uFEFF/, '');
  const lines = splitLines(cleaned);
  if (!lines.length) return [];
  const delimiter = detectDelimiter(lines);
  const headerRow = findStandardHeaderRow(lines, delimiter);
  return parseCSVLine(lines[headerRow] || '', delimiter);
}

// Return up to `maxRows` data rows (after the detected header) as raw cell
// arrays, using the same delimiter/preamble detection as the parser. Used to
// give the AI column-mapper a few concrete example rows for format inference.
export function parseCSVSample(csvContent: string, maxRows: number = 5): string[][] {
  const cleaned = csvContent.replace(/^﻿/, '');
  const lines = splitLines(cleaned);
  if (lines.length < 2) return [];
  const delimiter = detectDelimiter(lines);
  const headerRow = findStandardHeaderRow(lines, delimiter);
  const rows: string[][] = [];
  for (let i = headerRow + 1; i < lines.length && rows.length < maxRows; i++) {
    if (!lines[i].trim()) continue;
    const fields = parseCSVLine(lines[i], delimiter);
    if (fields.every(f => !f.trim())) continue; // skip separator rows
    rows.push(fields);
  }
  return rows;
}

export function parseCSVWithMappings(csvContent: string, mappings: Record<string, number>): CSVParseResult {
  return flagFutureTrades(parseCSVWithMappingsCore(csvContent, mappings));
}

function parseCSVWithMappingsCore(csvContent: string, mappings: Record<string, number>): CSVParseResult {
  csvContent = csvContent.replace(/^\uFEFF/, '');

  const result: CSVParseResult = {
    success: false,
    trades: [],
    errors: [],
    summary: {
      totalRows: 0,
      successfulParsed: 0,
      failed: 0,
      dateRange: null
    }
  };

  try {
    const rawLines = splitLines(csvContent);
    if (rawLines.length < 2) {
      result.errors.push('CSV file must contain at least a header row and one data row');
      return result;
    }

    // Use the same delimiter + preamble detection as parseCSVHeaders so the
    // mapped column indices line up and data starts after the real header row.
    const delimiter = detectDelimiter(rawLines);
    const headerRow = findStandardHeaderRow(rawLines, delimiter);
    const lines = rawLines.slice(headerRow);
    const decimalComma = detectDecimalComma(lines.slice(1), delimiter);

    // NinjaTrader's "Profit" and any "Net ..." P&L column are already net of
    // commissions — detect it from the header row so the importer doesn't
    // double-subtract costs, even when imported via a manual/AI column mapping.
    const headerCells = parseCSVLine(lines[0] || '', delimiter);
    const pnlIsNet = isNinjaTraderGrid(headerCells)
      || (mappings.pnl >= 0 && isNetPnlHeader(headerCells[mappings.pnl]));

    // Infer DD/MM vs MM/DD across the chosen date column.
    let dayFirst: boolean | undefined;
    const dateCol = mappings.openTime >= 0 ? mappings.openTime : mappings.closeTime;
    if (dateCol >= 0) {
      const samples: string[] = [];
      for (let i = 1; i < lines.length; i++) {
        if (!lines[i].trim()) continue;
        const f = parseCSVLine(lines[i], delimiter);
        if (f[dateCol]) samples.push(f[dateCol]);
      }
      dayFirst = detectDayFirst(samples) ?? resolveAmbiguousDayFirst(samples);
    }

    const dates: string[] = [];

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;

      try {
        const fields = parseCSVLine(line, delimiter);

        // Skip trailing separator rows (all cells empty) some exports append.
        if (fields.every(f => !f.trim())) continue;
        result.summary.totalRows++;

        const symbol = mappings.symbol >= 0 ? (fields[mappings.symbol] || '') : '';
        const side = mappings.side >= 0 ? (fields[mappings.side] || '') : '';
        const openPrice = mappings.openPrice >= 0 ? (fields[mappings.openPrice] || '') : '';
        const closePrice = mappings.closePrice >= 0 ? (fields[mappings.closePrice] || '') : '';
        const quantity = mappings.quantity >= 0 ? (fields[mappings.quantity] || '') : '';
        const pnl = mappings.pnl >= 0 ? (fields[mappings.pnl] || '') : '';

        const openTimeField = mappings.openTime >= 0 ? (fields[mappings.openTime] || '') : '';
        const closeTimeField = mappings.closeTime >= 0 ? (fields[mappings.closeTime] || '') : '';
        const commissionField = mappings.commission >= 0 ? (fields[mappings.commission] || '') : '';
        const feesField = mappings.fees >= 0 ? (fields[mappings.fees] || '') : '';
        const dateField = openTimeField || closeTimeField;

        if (!symbol || !side || !openPrice || !closePrice) {
          result.errors.push(`Row ${i + 1}: Missing required data (symbol: ${symbol}, side: ${side}, openPrice: ${openPrice}, closePrice: ${closePrice})`);
          result.summary.failed++;
          continue;
        }

        const entryNum = parseFloat(cleanNumeric(openPrice, decimalComma));
        const exitNum = parseFloat(cleanNumeric(closePrice, decimalComma));
        if (!isFinite(entryNum) || !isFinite(exitNum) || entryNum <= 0 || exitNum <= 0) {
          result.errors.push(`Row ${i + 1}: Invalid price (entry: ${openPrice}, exit: ${closePrice})`);
          result.summary.failed++;
          continue;
        }

        const parsedDate = parseDateString(dateField, dayFirst);
        const entryDate = openTimeField ? parseDateString(openTimeField, dayFirst) : parsedDate;
        const exitDate = closeTimeField ? parseDateString(closeTimeField, dayFirst) : parsedDate;
        dates.push(parsedDate);

        const trade: ParsedTrade = {
          symbol: symbol.trim(),
          side: normalizeSide(side),
          entryPrice: cleanNumeric(openPrice, decimalComma),
          exitPrice: cleanNumeric(closePrice, decimalComma),
          quantity: cleanNumeric(quantity, decimalComma) || '1',
          pnl: parseCurrency(pnl, decimalComma).toString(),
          date: parsedDate,
          entryDate,
          exitDate,
          commission: commissionField ? Math.abs(parseCurrency(commissionField, decimalComma)).toString() : undefined,
          fees: feesField ? Math.abs(parseCurrency(feesField, decimalComma)).toString() : undefined,
          pnlIsNet: pnlIsNet || undefined,
        };

        result.trades.push(trade);
        result.summary.successfulParsed++;
      } catch (error) {
        result.errors.push(`Row ${i + 1}: Parse error - ${error instanceof Error ? error.message : 'Unknown error'}`);
        result.summary.failed++;
      }
    }

    // P&L equal to both prices on every row means a price column was mapped
    // into the P&L slot (the classic orders-export mis-map — one user's 40
    // MNQ orders imported as +$1.17M of "profit"). Refuse the whole import
    // rather than store contract prices as profits.
    if (result.trades.length >= 3 && result.trades.every(t => {
      const pnl = parseFloat(t.pnl);
      return pnl !== 0 && pnl === parseFloat(t.entryPrice) && pnl === parseFloat(t.exitPrice);
    })) {
      result.trades = [];
      result.success = false;
      result.errors.push(
        'Import blocked: every row has P&L equal to its entry and exit price, which means a price column is mapped as P&L. ' +
        'This usually happens with orders/fills exports, which have no P&L column — export a trades or performance report from your platform instead.'
      );
      return result;
    }

    if (dates.length > 0) {
      const sortedDates = dates.sort();
      result.summary.dateRange = {
        earliest: sortedDates[0],
        latest: sortedDates[sortedDates.length - 1]
      };
    }

    result.success = result.trades.length > 0;

    if (result.trades.length === 0) {
      result.errors.push('No valid trades were parsed from the CSV file');
    }
  } catch (error) {
    result.errors.push(`General parsing error: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }

  return result;
}

export function validateCSVFile(file: File): Promise<string> {
  return new Promise(async (resolve, reject) => {
    const fileName = file.name.toLowerCase();
    const isCSV = fileName.endsWith('.csv');
    const isExcel = fileName.endsWith('.xlsx') || fileName.endsWith('.xls');

    if (!isCSV && !isExcel) {
      reject(new Error('Please select a CSV or Excel file'));
      return;
    }

    if (file.size === 0) {
      reject(new Error('The selected file is empty'));
      return;
    }

    if (file.size > 10 * 1024 * 1024) { // 10MB limit
      reject(new Error('File size too large. Please select a file smaller than 10MB'));
      return;
    }

    try {
      if (isExcel) {
        // Handle Excel files
        const [XLSX, arrayBuffer] = await Promise.all([
          import('xlsx'),
          file.arrayBuffer(),
        ]);
        const workbook = XLSX.read(arrayBuffer, { type: 'array' });
        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];
        const csvData = XLSX.utils.sheet_to_csv(worksheet);
        resolve(csvData);
      } else {
        // Handle CSV files
        const reader = new FileReader();
        reader.onload = (event) => {
          const content = event.target?.result as string;
          resolve(content);
        };
        reader.onerror = () => {
          reject(new Error('Failed to read the file'));
        };
        reader.readAsText(file);
      }
    } catch (error) {
      reject(new Error(`Failed to process file: ${error instanceof Error ? error.message : 'Unknown error'}`));
    }
  });
}
