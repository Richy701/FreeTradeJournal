import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { parseCSV, parseCSVWithMappings, findColumnIndex, parseCSVHeaders, dateFromFileName, detectNonTradeExport, isNetPnlHeader, isEmptyExport } from './csv-parser';
import { buildImportedTrades } from './import-trades';

describe('findColumnIndex', () => {
  it('prefers an exact header match over a substring collision', () => {
    // "Exit" must not match the "ExitedAt" timestamp column that precedes "ExitPrice".
    const headers = ['EnteredAt', 'ExitedAt', 'EntryPrice', 'ExitPrice'];
    const closePrice = findColumnIndex(headers, ['Close Price', 'Exit Price', 'Close', 'Exit', 'ExitPrice']);
    expect(headers[closePrice]).toBe('ExitPrice');
  });

  it('still falls back to substring matching when there is no exact match', () => {
    const headers = ['Net P/L'];
    expect(findColumnIndex(headers, ['PnL', 'P&L', 'Net P/L'])).toBe(0);
  });
});

describe('parseCSV — Topstep Trades export', () => {
  // Native Topstep "Trades" layout: timestamps BEFORE prices, plus a Fees column.
  // Previously this required manually renaming columns to import correctly.
  const csv = [
    'Id,ContractName,EnteredAt,ExitedAt,EntryPrice,ExitPrice,Fees,PnL,Size,Type',
    '1,MNQ,01/28/2026 14:30:00,01/28/2026 15:05:00,21450.25,21475.75,1.34,51.00,1,Long',
    '2,NQ,01/29/2026 09:31:00,01/29/2026 09:48:00,21500.00,21480.00,2.68,-400.00,1,Short',
  ].join('\n');

  it('imports natively without renaming columns', () => {
    const r = parseCSV(csv);
    expect(r.success).toBe(true);
    expect(r.summary.successfulParsed).toBe(2);
    expect(r.summary.failed).toBe(0);
  });

  it('maps entry/exit prices, not the timestamp columns', () => {
    const [a, b] = parseCSV(csv).trades;
    expect(a.entryPrice).toBe('21450.25');
    expect(a.exitPrice).toBe('21475.75');
    expect(b.entryPrice).toBe('21500.00');
    expect(b.exitPrice).toBe('21480.00');
  });

  it('normalizes side and pulls the Fees column into the fees field', () => {
    const [a, b] = parseCSV(csv).trades;
    expect(a.side).toBe('long');
    expect(b.side).toBe('short');
    expect(a.fees).toBe('1.34');
    expect(b.fees).toBe('2.68');
  });

  it('keeps separate entry and exit timestamps', () => {
    const [a] = parseCSV(csv).trades;
    expect(a.entryDate).toBe('2026-01-28T14:30:00');
    expect(a.exitDate).toBe('2026-01-28T15:05:00');
  });
});

describe('parseCSV — Topstep Trades export with separate Fees and Commissions', () => {
  // Real Topstep "Trades Export" layout: GROSS PnL plus distinct Fees and
  // Commissions columns. Both must be captured separately so net = PnL − both.
  const csv = [
    'Id,ContractName,Entry Time,Exit Time,Entry,Exit,Fees,PnL,Size,Type,TradeDay,TradeDuration,Commissions',
    '1,NQM6,06/03/2026 08:51:06 -05:00,06/03/2026 08:51:37 -05:00,"$30,562.25 ","$30,578.25 ",14,1600,5,Long,06/03/2026 08:51:06 -05:00,00:30.4,5',
    '2,NQM6,06/05/2026 08:44:14 -05:00,06/05/2026 08:44:22 -05:00,"$29,946.00 ","$29,956.00 ",14,-1000,5,Short,06/05/2026 08:44:14 -05:00,00:08.2,5',
  ].join('\n');

  it('reads Fees and Commissions as distinct fields without dropping either', () => {
    const [a, b] = parseCSV(csv).trades;
    expect(a.commission).toBe('5');
    expect(a.fees).toBe('14');
    expect(b.commission).toBe('5');
    expect(b.fees).toBe('14');
  });

  it('parses gross PnL and prices through currency formatting', () => {
    const [a] = parseCSV(csv).trades;
    expect(a.pnl).toBe('1600');
    expect(a.side).toBe('long');
    expect(a.entryPrice).toBe('30562.25');
    expect(a.exitPrice).toBe('30578.25');
  });
});

describe('parseCSV — Tradovate Trades / Performance export', () => {
  // Real Tradovate "Trades" export: one row per completed round-trip, with no
  // Side column (direction implied by which leg filled first) and P&L already
  // realized in accounting format ("$(400.00)" = a $400 loss).
  const csv = [
    'symbol,_priceFormat,_priceFormatType,_tickSize,buyFillId,sellFillId,qty,buyPrice,sellPrice,pnl,boughtTimestamp,soldTimestamp,duration',
    'MNQM6,-2,0,0.25,537862110007,537862110018,5,28531.75,28491.75,$(400.00),06/10/2026 16:00:05,06/10/2026 16:00:29,24sec',
    'MNQM6,-2,0,0.25,537862110155,537862110184,5,29262.00,29382.00,"$1,200.00",06/12/2026 09:45:49,06/12/2026 09:57:07,11min 18sec',
  ].join('\n');

  it('imports the performance export without manual column mapping', () => {
    const r = parseCSV(csv);
    expect(r.success).toBe(true);
    expect(r.summary.successfulParsed).toBe(2);
    expect(r.summary.failed).toBe(0);
  });

  it('parses accounting-style P&L (parentheses = loss, $ and commas stripped)', () => {
    const [a, b] = parseCSV(csv).trades;
    expect(a.pnl).toBe('-400.00');
    expect(b.pnl).toBe('1200.00');
  });

  it('derives side from leg order and maps entry/exit prices accordingly', () => {
    const [a] = parseCSV(csv).trades;
    expect(a.side).toBe('long'); // bought before sold
    expect(a.entryPrice).toBe('28531.750000');
    expect(a.exitPrice).toBe('28491.750000');
    expect(a.entryDate).toBe('2026-06-10T16:00:05');
    expect(a.exitDate).toBe('2026-06-10T16:00:29');
  });
});

describe('parseCSV — NinjaTrader Grid (Trade Performance) export', () => {
  // NinjaTrader's "Trades" grid export: one row per completed round-trip. The
  // side lives in a "Market pos." column (Long/Short), Profit uses accounting
  // negatives ("($75.90)" = a loss), and the file ends with blank separator rows.
  const csv = [
    'Instrument,Account,Market pos.,Qty,Entry time,Exit time,Entry price,Exit price,Profit,Commission',
    'MNQ SEP26,DEMO6557236,Long,1,7/2/2026 9:12,7/2/2026 9:13,30220,30245,$48.10 ,$0.78 ',
    'MNQ SEP26,DEMO6557236,Long,1,7/2/2026 9:23,7/2/2026 9:23,30123.75,30086.75,($75.90),$0.78 ',
    ',,,,,,,,,',
    ',,,,,,,,,',
  ].join('\n');

  it('imports without manual mapping and ignores trailing blank rows', () => {
    const r = parseCSV(csv);
    expect(r.success, `errors: ${r.errors.join('; ')}`).toBe(true);
    expect(r.summary.successfulParsed).toBe(2);
    expect(r.summary.failed).toBe(0);
  });

  it('maps "Market pos." to side and honors accounting-negative P&L', () => {
    const [win, loss] = parseCSV(csv).trades;
    expect(win.side).toBe('long');
    expect(win.pnl).toBe('48.1');
    expect(loss.side).toBe('long');
    expect(loss.pnl).toBe('-75.9'); // ($75.90) is a loss, not a gain
  });

  it('flags Profit as already-net so commissions are not subtracted twice', () => {
    const [win] = parseCSV(csv).trades;
    expect(win.pnlIsNet).toBe(true);
  });
});

describe('parseCSV — NinjaTrader Executions export', () => {
  // NinjaTrader 8 "Executions" tab export: one row per FILL with an E/X column,
  // NinjaTrader-style instrument names ("MNQ 09-26"), locale timestamps with
  // AM/PM, "Sell short" / "Buy to cover" actions and a per-fill Commission.
  const csv = [
    'Instrument,Action,Quantity,Price,Time,ID,E/X,Position,Order ID,Name,Commission,Rate,Account,Connection',
    'MNQ 09-26,Buy,2,23500.25,9/8/2026 9:31:05 AM,a1,Entry,2 L,o1,Entry,$1.04,1,Sim101,Playback101',
    'MNQ 09-26,Sell,1,23510.25,9/8/2026 9:32:10 AM,a2,Exit,1 L,o2,Target1,$0.52,1,Sim101,Playback101',
    'MNQ 09-26,Sell,1,23505.75,9/8/2026 9:33:40 AM,a3,Exit,-,o3,Target2,$0.52,1,Sim101,Playback101',
    'MNQ 09-26,Sell short,1,23520.00,9/8/2026 9:40:00 AM,a4,Entry,1 S,o4,Entry,$0.52,1,Sim101,Playback101',
    'MNQ 09-26,Buy to cover,1,23515.00,9/8/2026 9:41:30 AM,a5,Exit,-,o5,Stop1,$0.52,1,Sim101,Playback101',
    'ES 12-26,Buy,1,5500.50,9/8/2026 10:05:00 AM,a6,Entry,1 L,o6,Entry,$2.25,1,Sim101,Playback101',
    'ES 12-26,Sell,2,5504.50,9/8/2026 10:07:15 AM,a7,Exit,1 S,o7,Reverse,$4.50,1,Sim101,Playback101',
    'ES 12-26,Buy,1,5502.00,9/8/2026 10:09:45 AM,a8,Exit,-,o8,Exit,$2.25,1,Sim101,Playback101',
  ].join('\n');

  it('auto-detects the layout and pairs fills into round-trip trades', () => {
    const r = parseCSV(csv);
    expect(r.success, `errors: ${r.errors.join('; ')}`).toBe(true);
    expect(r.trades).toHaveLength(5);
    expect(r.summary.failed).toBe(0);
    expect(r.errors).toHaveLength(0); // everything closed, nothing left open
  });

  it('splits a partial exit into one trade per closing fill with multiplier-aware P&L', () => {
    const [t1, t2] = parseCSV(csv).trades;
    expect(t1.symbol).toBe('MNQ 09-26');
    expect(t1.side).toBe('long');
    expect(t1.quantity).toBe('1');
    expect(t1.entryPrice).toBe('23500.250000');
    expect(t1.exitPrice).toBe('23510.250000');
    expect(t1.pnl).toBe('20.00'); // 10 pts x $2 (MNQ)
    expect(t1.entryDate).toBe('2026-09-08T09:31:05');
    expect(t1.exitDate).toBe('2026-09-08T09:32:10');
    expect(t2.exitPrice).toBe('23505.750000');
    expect(t2.pnl).toBe('11.00');
  });

  it('reads "Sell short" / "Buy to cover" as a short round-trip', () => {
    const short = parseCSV(csv).trades[2];
    expect(short.side).toBe('short');
    expect(short.entryPrice).toBe('23520.000000');
    expect(short.exitPrice).toBe('23515.000000');
    expect(short.pnl).toBe('10.00');
  });

  it('handles a fill that flips the position (2-lot sell against a 1-lot long)', () => {
    const [, , , esLong, esShort] = parseCSV(csv).trades;
    expect(esLong.side).toBe('long');
    expect(esLong.pnl).toBe('200.00'); // 4 pts x $50
    expect(esShort.side).toBe('short');
    expect(esShort.entryPrice).toBe('5504.500000');
    expect(esShort.exitPrice).toBe('5502.000000');
    expect(esShort.pnl).toBe('125.00'); // 2.5 pts x $50
  });

  it('prorates per-fill commission onto each trade so the file total is preserved', () => {
    const trades = parseCSV(csv).trades;
    expect(trades.map(t => t.commission)).toEqual(['1.04', '1.04', '1.04', '4.50', '4.50']);
    const total = trades.reduce((s, t) => s + parseFloat(t.commission || '0'), 0);
    expect(total).toBeCloseTo(12.12, 2); // sum of the Commission column
    // P&L from prices is gross, so the importer subtracts commission once.
    const built = buildImportedTrades(trades, { fileName: 'x.csv', accountId: 'a' });
    expect(built[0].brokerPnL).toBeCloseTo(20, 2);
    expect(built[0].commission).toBeCloseTo(1.04, 2);
    expect(built[0].pnl).toBeCloseTo(18.96, 2);
  });

  it('imports a European-locale export (semicolons, decimal commas, day-first dates)', () => {
    const eu = [
      'Instrument;Action;Quantity;Price;Time;ID;E/X;Position;Order ID;Name;Commission;Rate;Account;Connection',
      'MNQ 09-26;Buy;1;23500,25;14.09.2026 09:31:05;a1;Entry;1 L;o1;Entry;0,52;1;Sim101;Playback101',
      'MNQ 09-26;Sell;1;23510,25;14.09.2026 09:32:10;a2;Exit;-;o2;Exit;0,52;1;Sim101;Playback101',
    ].join('\n');
    const r = parseCSV(eu);
    expect(r.success, `errors: ${r.errors.join('; ')}`).toBe(true);
    expect(r.trades).toHaveLength(1);
    expect(r.trades[0].entryPrice).toBe('23500.250000');
    expect(r.trades[0].pnl).toBe('20.00');
    expect(r.trades[0].commission).toBe('1.04');
    expect(r.trades[0].entryDate).toBe('2026-09-14T09:31:05');
  });

  it('reports fills that never closed instead of inventing a trade', () => {
    const open = [
      'Instrument,Action,Quantity,Price,Time,ID,E/X,Position,Order ID,Name,Commission,Rate,Account,Connection',
      'MNQ 09-26,Buy,2,23500.25,9/8/2026 9:31:05 AM,a1,Entry,2 L,o1,Entry,$1.04,1,Sim101,Playback101',
      'MNQ 09-26,Sell,1,23510.25,9/8/2026 9:32:10 AM,a2,Exit,1 L,o2,Target1,$0.52,1,Sim101,Playback101',
    ].join('\n');
    const r = parseCSV(open);
    expect(r.trades).toHaveLength(1);
    expect(r.errors.join(' ')).toMatch(/1 contract\(s\) still open/);
  });

  it('does not steal the NinjaTrader Trades grid export (round-trip rows)', () => {
    const grid = [
      'Instrument,Account,Market pos.,Qty,Entry time,Exit time,Entry price,Exit price,Profit,Commission',
      'MNQ SEP26,DEMO,Long,1,7/2/2026 9:12,7/2/2026 9:13,30220,30245,$48.10 ,$0.78 ',
    ].join('\n');
    const r = parseCSV(grid);
    expect(r.trades).toHaveLength(1);
    expect(r.trades[0].pnlIsNet).toBe(true);
  });
});

describe('parseCSV — "Net P/L" column alongside a Commission column', () => {
  // Apex/Rithmic-style file: "Net P/L" is already after commissions, so the
  // imported total must equal the column's sum (what the preview shows).
  const csv = [
    'Symbol,Side,Qty,Entry Price,Exit Price,Entry Time,Exit Time,Commission,Net P/L',
    'MNQU6,Buy,1,23500.00,23510.00,09/08/2026 09:31:05,09/08/2026 09:32:10,1.24,18.76',
    'MNQU6,Sell,1,23520.00,23515.00,09/08/2026 09:40:00,09/08/2026 09:41:30,1.24,8.76',
  ].join('\n');

  it('keeps the imported net total equal to the Net P/L column', () => {
    const built = buildImportedTrades(parseCSV(csv).trades, { fileName: 'x.csv', accountId: 'a' });
    const total = built.reduce((s, t) => s + t.pnl, 0);
    expect(total).toBeCloseTo(27.52, 2);
    // Commission is still recorded, with gross reconstructed on top of net
    expect(built[0].commission).toBeCloseTo(1.24, 2);
    expect(built[0].brokerPnL).toBeCloseTo(20, 2);
  });

  it('does the same when the columns are mapped by hand', () => {
    const r = parseCSVWithMappings(csv, {
      symbol: 0, side: 1, quantity: 2, openPrice: 3, closePrice: 4,
      openTime: 5, closeTime: 6, commission: 7, fees: -1, pnl: 8,
    });
    expect(r.trades.every(t => t.pnlIsNet)).toBe(true);
  });

  it('still treats a plain or Gross P&L column as before costs', () => {
    expect(isNetPnlHeader('Net P/L')).toBe(true);
    expect(isNetPnlHeader('Net Profit')).toBe(true);
    expect(isNetPnlHeader('Realized P&L')).toBe(false);
    expect(isNetPnlHeader('Gross P/L')).toBe(false);
    expect(isNetPnlHeader('Profit')).toBe(false);
  });
});

describe('parseCSV — Tradovate Orders History export', () => {
  // Real Tradovate "Orders History" export: one row per ORDER (including
  // Canceled working orders), with the leading "orderId" column and no
  // open/close-price or P&L column names the generic parser recognises. A blank
  // cell in the first data row previously fooled findStandardHeaderRow into
  // treating that data row as the header, so the real header (and the Tradovate
  // detector) never ran. Filled rows must pair into completed trades.
  const csv = [
    'orderId,Account,Order ID,B/S,Contract,Product,Product Description,avgPrice,filledQty,Fill Time,lastCommandId,Status,_priceFormat,_priceFormatType,_tickSize,spreadDefinitionId,Version ID,Timestamp,Date,Quantity,Text,Type,Limit Price,Stop Price,decimalLimit,decimalStop,Filled Qty,Avg Fill Price,decimalFillAvg,Venue,Notional Value,Currency',
    '537862110004,TDFYSL50309938221,537862110004, Buy,MNQM6,MNQ,Micro E-mini NASDAQ-100,28531.75,5,06/10/2026 16:00:05,537862110004, Filled,-2,0,0.25,,537862110004,06/10/2026 16:00:04,6/10/26,5,Chart, Market,,,,,5,28531.75,28531.75,,"285,317.50",USD',
    '537862110015,TDFYSL50309938221,537862110015, Sell,MNQM6,MNQ,Micro E-mini NASDAQ-100,28491.75,5,06/10/2026 16:00:29,537862110015, Filled,-2,0,0.25,,537862110015,06/10/2026 16:00:29,6/10/26,5,multibracket, Market,,,,,5,28491.75,28491.75,,"284,917.50",USD',
    '537862110026,TDFYSL50309938221,537862110026, Buy,MNQM6,MNQ,Micro E-mini NASDAQ-100,,,,537862110036, Canceled,-2,0,0.25,,537862110036,06/10/2026 16:00:29,6/10/26,5,multibracket, Limit,27891.75,,27891.75,,,,,,,USD',
  ].join('\n');

  it('detects the Orders History layout despite blank cells in the first data row', () => {
    const r = parseCSV(csv);
    expect(r.success).toBe(true);
    expect(r.trades).toHaveLength(1); // one Buy+Sell round-trip; Canceled order ignored
    expect(r.summary.failed).toBe(0);
  });

  it('pairs the filled fills into a long trade with multiplier-aware P&L', () => {
    const [t] = parseCSV(csv).trades;
    expect(t.symbol).toBe('MNQM6');
    expect(t.side).toBe('long'); // bought then sold
    expect(t.entryPrice).toBe('28531.750000');
    expect(t.exitPrice).toBe('28491.750000');
    expect(t.quantity).toBe('5');
    expect(t.pnl).toBe('-400.00'); // (28491.75 - 28531.75) * 5 * 2 (MNQ multiplier)
  });
});

describe('parseCSV — MT5 / IC Markets position history', () => {
  // Real IC Markets "Mt5 Position History List" shape: two title rows above the
  // header, each position split into an opening + closing leg sharing a Position
  // id, both prices in the single "Open Price" column, profit on the close leg.
  const csv = [
    'Report,,,,,,,,',
    'Name: Mt5 Position History List ,Produced At: 17/06/2026 19:49,,,,,,,',
    'Symbol,Account Number,Position,Position Status,Date Time,Transaction Type,Trade Volume Lots,Open Price,Profit',
    'XAUUSD    ,7390495,4272445503,Closed,3/2/2026 1:47:41 AM,Trade Buy In,0.01,5385.06,0',
    'XAUUSD    ,7390495,4272445503,Closed,3/2/2026 2:01:35 AM,Trade Sell Out,0.01,5377.31,-5.78',
    'XAUUSD    ,7390495,4299999999,Closed,5/14/2026 12:52:45 PM,Trade Sell In,0.02,5400.00,0',
    'XAUUSD    ,7390495,4299999999,Closed,5/14/2026 1:42:02 PM,Trade Buy Out,0.02,5390.00,20.00',
  ].join('\n');

  it('skips the preamble and pairs two legs into one trade per position', () => {
    const r = parseCSV(csv);
    expect(r.success).toBe(true);
    expect(r.trades).toHaveLength(2);
    expect(r.summary.successfulParsed).toBe(2);
  });

  it('derives side, entry/exit price, lots and pnl from the paired legs', () => {
    const [long, short] = parseCSV(csv).trades;
    expect(long.symbol).toBe('XAUUSD');
    expect(long.side).toBe('long');
    expect(long.entryPrice).toBe('5385.060000');
    expect(long.exitPrice).toBe('5377.310000');
    expect(long.quantity).toBe('0.01');
    expect(long.pnl).toBe('-5.78');

    expect(short.side).toBe('short');
    expect(short.entryPrice).toBe('5400.000000');
    expect(short.exitPrice).toBe('5390.000000');
    expect(short.pnl).toBe('20.00');
  });

  it('parses AM/PM timestamps without collapsing PM into the AM hour', () => {
    const short = parseCSV(csv).trades[1];
    expect(short.entryDate).toBe('2026-05-14T12:52:45');
    expect(short.exitDate).toBe('2026-05-14T13:42:02');
  });
});

describe('parseCSV — cross-broker robustness', () => {
  it('maps B/S single-letter sides correctly (B = long, not short)', () => {
    const csv = [
      'Symbol,Side,Open Price,Close Price,Volume,Profit,Open Time',
      'EURUSD,B,1.0850,1.0900,1,50,2026-01-15 10:00:00',
      'EURUSD,S,1.0900,1.0850,1,50,2026-01-16 10:00:00',
    ].join('\n');
    const [a, b] = parseCSV(csv).trades;
    expect(a.side).toBe('long');
    expect(b.side).toBe('short');
  });

  it('parses 12-hour AM/PM times without collapsing PM into AM', () => {
    const csv = [
      'Symbol,Type,Entry Price,Exit Price,Qty,PnL,Open Time,Close Time',
      'AAPL,Long,150.00,152.00,10,20,01/15/2026 09:30:00 AM,01/15/2026 03:45:00 PM',
    ].join('\n');
    const [t] = parseCSV(csv).trades;
    expect(t.entryDate).toBe('2026-01-15T09:30:00');
    expect(t.exitDate).toBe('2026-01-15T15:45:00');
    expect(t.quantity).toBe('10'); // "Qty" synonym recognized
  });

  it('infers DD/MM (day-first) for the whole file when a value proves it', () => {
    // 20/03 is unambiguous day-first, so 07/03 must be 7 March (not 3 July).
    const csv = [
      'Symbol,Side,Open Price,Close Price,Lots,Profit,Open Time',
      'EURUSD,buy,1.085,1.090,1,50,07/03/2026 10:00:00',
      'GBPUSD,sell,1.27,1.26,1,90,20/03/2026 11:00:00',
    ].join('\n');
    const [a] = parseCSV(csv).trades;
    expect(a.entryDate).toBe('2026-03-07T10:00:00');
  });

  it('handles European semicolon-delimited files with decimal commas', () => {
    const csv = [
      'Symbol;Side;Open Price;Close Price;Lots;Profit;Open Time',
      'EURUSD;buy;1,0850;1,0900;1;50,50;2026-01-15 10:00:00',
    ].join('\n');
    const r = parseCSV(csv);
    expect(r.success).toBe(true);
    const [t] = r.trades;
    expect(t.entryPrice).toBe('1.0850');
    expect(t.exitPrice).toBe('1.0900');
    expect(t.pnl).toBe('50.5');
  });

  it('handles tab-separated files', () => {
    const csv = [
      'Symbol\tSide\tOpen Price\tClose Price\tLots\tProfit',
      'EURUSD\tbuy\t1.0850\t1.0900\t1\t50',
    ].join('\n');
    const [t] = parseCSV(csv).trades;
    expect(t.entryPrice).toBe('1.0850');
    expect(t.exitPrice).toBe('1.0900');
  });

  it('skips a preamble/title row above the real header (non-MT5)', () => {
    const csv = [
      'Account Statement - Generated 2026-01-20',
      'Symbol,Side,Open Price,Close Price,Lots,Profit,Open Time',
      'EURUSD,buy,1.0850,1.0900,1,50,2026-01-15 10:00:00',
    ].join('\n');
    const r = parseCSV(csv);
    expect(r.success).toBe(true);
    expect(r.trades).toHaveLength(1);
  });

  it('rejects unparseable files instead of importing one-field garbage', () => {
    const csv = ['random junk line', 'another junk line'].join('\n');
    const r = parseCSV(csv);
    expect(r.success).toBe(false);
    expect(r.trades).toHaveLength(0);
  });

  it('skips rows with invalid prices rather than importing entry=exit=0', () => {
    const csv = [
      'Symbol,Side,Open Price,Close Price,Lots,Profit',
      'EURUSD,buy,not-a-number,also-bad,1,50',
      'GBPUSD,sell,1.27,1.26,1,90',
    ].join('\n');
    const r = parseCSV(csv);
    expect(r.summary.successfulParsed).toBe(1);
    expect(r.summary.failed).toBe(1);
    expect(r.trades[0].symbol).toBe('GBPUSD');
  });

  it('still imports a normal US comma CSV unchanged', () => {
    const csv = [
      'Symbol,Side,Open Price,Close Price,Lots,Profit,Open Time',
      'EURUSD,buy,1.0850,1.0900,1,50,2026-01-15 10:00:00',
    ].join('\n');
    const [t] = parseCSV(csv).trades;
    expect(t.side).toBe('long');
    expect(t.entryPrice).toBe('1.0850');
    expect(t.pnl).toBe('50');
  });
});

describe('parseCSVHeaders — header-row detection for arbitrary formats', () => {
  it('skips a title/preamble row and returns the real header of an unknown format', () => {
    // Unknown broker: no symbol/price-named columns the generic heuristic knows,
    // plus a junk preamble row on top. The structural fallback should still pick
    // the textual header row, not the numeric data row, so the mapping dialog
    // shows real column names.
    const csv = [
      'My Broker Export,,,,',
      'Ticker,Direction,In,Out,Net',
      'AAPL,long,180.5,185.0,450',
      'TSLA,short,250.0,240.0,1000',
    ].join('\n');
    expect(parseCSVHeaders(csv)).toEqual(['Ticker', 'Direction', 'In', 'Out', 'Net']);
  });

  it('does not mistake a data row with blank cells for the header', () => {
    // Regression: a blank cell used to match every column candidate, letting the
    // first data row pose as the header.
    const csv = [
      'orderId,B/S,Contract,Status,Avg Fill Price,Filled Qty,Product',
      '1, Buy,MNQM6, Filled,28531.75,5,MNQ',
      '2, Buy,MNQM6, Canceled,,,MNQ',
    ].join('\n');
    expect(parseCSVHeaders(csv)[0]).toBe('orderId');
  });
});

describe('parseCSV — silent numeric/date corruption regressions', () => {
  it('maps two-digit years to 2000+, not 1926', () => {
    const csv = [
      'Symbol,Side,Open Price,Close Price,Lots,Profit,Open Time',
      'EURUSD,buy,1.0850,1.0900,1,50,6/10/26 10:00:00',
    ].join('\n');
    const [t] = parseCSV(csv).trades;
    expect(t.entryDate).toBe('2026-06-10T10:00:00');
  });

  it('reads dashed day-first dates as DD-MM-YYYY, not as year 19', () => {
    // "19-08-2026" used to fall into the ISO branch as new Date(19, 7, 2026)
    // and import every 2026 trade into February 1925 (Indian broker exports).
    const csv = [
      'Symbol,Side,Quantity,Entry Price,Exit Price,Open Time,Close Time,P&L',
      'NIFTY,Buy,1,100,110,19-08-2026 13:35,19-08-2026 14:05,10',
      'NIFTY,Buy,1,100,110,03-08-2026,03-08-2026,10',
      'NIFTY,Buy,1,100,110,19-08-26 09:15:00,19-08-26 09:45:00,10',
    ].join('\n');
    const r = parseCSV(csv);
    expect(r.trades.map(t => t.entryDate)).toEqual([
      '2026-08-19T13:35:00',
      '2026-08-03T00:00:00', // day-first inferred from the 19-08 rows
      '2026-08-19T09:15:00',
    ]);
    expect(r.trades[0].exitDate).toBe('2026-08-19T14:05:00');
  });

  it('still reads ISO dashed dates as YYYY-MM-DD', () => {
    const csv = [
      'Symbol,Side,Quantity,Entry Price,Exit Price,Open Time,P&L',
      'NIFTY,Buy,1,100,110,2026-08-19 13:35:00,10',
      'NIFTY,Buy,1,100,110,2026-08-19,10',
    ].join('\n');
    const [a, b] = parseCSV(csv).trades;
    expect(a.entryDate).toBe('2026-08-19T13:35:00');
    expect(b.entryDate).toBe('2026-08-19T00:00:00');
  });

  it('parses IBKR thousands-separated P&L instead of truncating at the comma', () => {
    // "1,234.56" with raw parseFloat used to import as $1.00.
    const csv = [
      'Symbol,Buy/Sell,Quantity,TradePrice,ClosePrice,FifoPnlRealized,OpenDateTime,CloseDateTime',
      'AAPL,SELL,10,150.00,160.00,"1,234.56",2026-06-10 10:00:00,2026-06-10 15:00:00',
    ].join('\n');
    const r = parseCSV(csv);
    expect(r.summary.successfulParsed).toBe(1);
    expect(r.trades[0].pnl).toBe('1234.56');
  });

  it('honors a plain minus sign in Tradovate P&L, not just parentheses', () => {
    const csv = [
      'symbol,_priceFormat,_priceFormatType,_tickSize,buyFillId,sellFillId,qty,buyPrice,sellPrice,pnl,boughtTimestamp,soldTimestamp,duration',
      'MNQM6,-2,0,0.25,537862110007,537862110018,5,28531.75,28491.75,-$400.00,06/10/2026 16:00:05,06/10/2026 16:00:29,24sec',
    ].join('\n');
    const [t] = parseCSV(csv).trades;
    expect(t.pnl).toBe('-400.00');
  });
});

describe('parseCSV — DAS Trader execution export', () => {
  const DAS_CSV = [
    'Time,Symbol,Side,Price,Qty,Route,Broker,Account,Type,Cloid,Liq',
    '09:31:05,TSLA,B,372.50,100,SMAT,DAS,SIM1,Market,C1,R',
    '09:45:12,TSLA,S,375.20,100,SMAT,DAS,SIM1,Market,C2,A',
    '10:02:33,SPCX,B,121.43,200,SMAT,DAS,SIM1,Limit,C3,R',
    '10:15:47,SPCX,S,121.50,100,SMAT,DAS,SIM1,Limit,C4,A',
    '10:20:05,SPCX,S,121.80,100,SMAT,DAS,SIM1,Limit,C5,A',
    '11:05:00,AMD,SS,142.10,50,SMAT,DAS,SIM1,Market,C6,R',
    '11:30:00,AMD,B,141.20,50,SMAT,DAS,SIM1,Market,C7,A',
  ].join('\n');

  it('FIFO-pairs fills into round trips with real entry/exit and P&L', () => {
    const r = parseCSV(DAS_CSV);
    expect(r.success, `errors: ${r.errors.join('; ')}`).toBe(true);
    expect(r.trades.length).toBe(4);

    const tsla = r.trades.find(t => t.symbol === 'TSLA')!;
    expect(tsla.side).toBe('long');
    expect(parseFloat(tsla.entryPrice)).toBeCloseTo(372.5, 2);
    expect(parseFloat(tsla.exitPrice)).toBeCloseTo(375.2, 2);
    expect(tsla.pnl).toBe('270.00'); // 2.70 x 100 shares, no futures multiplier

    // Partial exits: one 200-share open split across two closes
    const spcx = r.trades.filter(t => t.symbol === 'SPCX');
    expect(spcx.map(t => t.pnl).sort()).toEqual(['37.00', '7.00']);
    expect(spcx.every(t => t.entryPrice !== t.exitPrice)).toBe(true);

    // SS (short sell) then B (cover) = a short trade
    const amd = r.trades.find(t => t.symbol === 'AMD')!;
    expect(amd.side).toBe('short');
    expect(amd.pnl).toBe('45.00'); // 0.90 x 50
  });

  it('anchors time-only clocks to the date in the filename', () => {
    vi.useFakeTimers({ now: new Date(2026, 7, 1) });
    try {
      const r = parseCSV(DAS_CSV, { fileName: 'July20.csv' });
      expect(r.trades[0].entryDate!.startsWith('2026-07-20T')).toBe(true);
      expect(r.trades[0].exitDate!.startsWith('2026-07-20T')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does NOT hijack round-trip exports that happen to have Time/Symbol/Side columns', () => {
    const csv = [
      'Time,Symbol,Side,Entry Price,Exit Price,Qty,Profit',
      '2026-07-20 09:31:05,TSLA,buy,372.50,375.20,100,270',
    ].join('\n');
    const r = parseCSV(csv);
    expect(r.trades.length).toBe(1);
    expect(r.trades[0].entryPrice).not.toBe(r.trades[0].exitPrice);
    expect(parseFloat(r.trades[0].pnl)).toBeCloseTo(270, 2);
  });

  it('reports still-open positions instead of inventing trades', () => {
    const csv = [
      'Time,Symbol,Side,Price,Qty,Route,Broker,Account,Type,Cloid,Liq',
      '09:31:05,TSLA,B,372.50,100,SMAT,DAS,SIM1,Market,C1,R',
    ].join('\n');
    const r = parseCSV(csv);
    expect(r.success).toBe(false);
    expect(r.errors.some(e => e.includes('still open'))).toBe(true);
  });
});

describe('dateFromFileName', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('parses month-name filenames like DAS daily exports', () => {
    vi.useFakeTimers({ now: new Date(2026, 7, 1) });
    expect(dateFromFileName('July20.csv')).toEqual({ y: 2026, m: 7, d: 20 });
    expect(dateFromFileName('Jul 20 2026.csv')).toEqual({ y: 2026, m: 7, d: 20 });
  });

  it('uses last year when a filename without a year would land in the future', () => {
    vi.useFakeTimers({ now: new Date(2027, 0, 1) });
    expect(dateFromFileName('July20.csv')).toEqual({ y: 2026, m: 7, d: 20 });
  });

  it('parses numeric dates in either order', () => {
    expect(dateFromFileName('2026-07-20.csv')).toEqual({ y: 2026, m: 7, d: 20 });
    expect(dateFromFileName('07-20-2026.csv')).toEqual({ y: 2026, m: 7, d: 20 });
  });

  it('returns null when the filename has no date', () => {
    expect(dateFromFileName('my-trades.csv')).toBeNull();
  });
});

describe('detectNonTradeExport', () => {
  it('flags an open-positions snapshot (unrealized P/L, no realized result)', () => {
    expect(detectNonTradeExport(['Symbol', 'Position', 'Avg Price', 'Current Price', 'Market Value', 'Unrealized P/L']))
      .toBe('open-positions');
  });

  it('flags an account statement (balances and transfers, no instrument)', () => {
    expect(detectNonTradeExport(['Date', 'Description', 'Deposit', 'Withdrawal', 'Balance']))
      .toBe('account-statement');
  });

  it('flags an order history (order lifecycle columns, no realized result)', () => {
    expect(detectNonTradeExport(['Order ID', 'Symbol', 'Side', 'Qty', 'Limit Price', 'Status', 'Time in Force']))
      .toBe('order-history');
  });

  it('flags the Tradovate account summary (one total per day, no trades)', () => {
    expect(detectNonTradeExport(['Account ID', 'Account Name', 'Trade Date', 'Total Amount', 'Total Realized PNL']))
      .toBe('daily-summary');
  });

  it('flags the Tradovate cash history (balance changes, not trades)', () => {
    expect(detectNonTradeExport(['Account', 'Transaction ID', 'Timestamp', 'Date', 'Delta', 'Amount', 'Cash Change Type', 'Currency', 'Contract']))
      .toBe('cash-history');
  });

  it('does not mistake a trade export with a total P&L column for a daily summary', () => {
    expect(detectNonTradeExport(['Symbol', 'Side', 'Qty', 'Entry Price', 'Exit Price', 'Total PnL']))
      .toBeNull();
  });

  it('never flags a file that carries a realized result column', () => {
    expect(detectNonTradeExport(['Symbol', 'Side', 'Qty', 'Entry', 'Exit', 'Realized P/L', 'Status']))
      .toBeNull();
    expect(detectNonTradeExport(['Ticket', 'Symbol', 'Profit', 'Balance', 'Deposit', 'Withdrawal']))
      .toBeNull();
  });

  it('stays null for an ordinary unrecognized trade export', () => {
    expect(detectNonTradeExport(['Instrument', 'Direction', 'Entry Price', 'Exit Price', 'Contracts', 'Result']))
      .toBeNull();
  });

  it('surfaces the plain-English message from parseCSV on a wrong file', () => {
    const csv = [
      'Symbol,Position,Avg Price,Current Price,Market Value,Unrealized P/L',
      'AAPL,100,180.50,182.10,18210.00,160.00',
    ].join('\n');
    const r = parseCSV(csv);
    expect(r.success).toBe(false);
    expect(r.errors[0]).toContain('open positions');
  });
});

describe('parseCSV — ambiguous date order resolved by future-date check', () => {
  // Every date in these files has day and month ≤ 12, so detectDayFirst()
  // cannot decide from digits alone. Frozen clock: 12 Aug 2026.
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 12, 12, 0, 0));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const mk = (dates: string[]) =>
    [
      'Symbol,Side,Open Price,Close Price,Quantity,PnL,Open Time',
      ...dates.map((d, i) => `EURUSD,Buy,1.1000,1.1050,1,${50 + i},${d}`),
    ].join('\n');

  it('flips to day-first when the US reading would put trades in the future', () => {
    // Real dates: 10 March and 5 June 2026. Read month-first they become
    // 3 October (future) and 6 May — exactly the Abhinav case.
    const r = parseCSV(mk(['10/03/2026 09:30:00', '05/06/2026 10:15:00']));
    expect(r.success).toBe(true);
    expect(r.trades[0].entryDate).toBe('2026-03-10T09:30:00');
    expect(r.trades[1].entryDate).toBe('2026-06-05T10:15:00');
    expect(r.warnings).toBeUndefined();
  });

  it('keeps the US default when neither reading produces future dates', () => {
    const r = parseCSV(mk(['05/06/2026 10:15:00']));
    expect(r.trades[0].entryDate).toBe('2026-05-06T10:15:00');
  });

  it('warns when trades are future-dated under every reading', () => {
    // 12 December is in the future whichever way it is read.
    const r = parseCSV(mk(['12/12/2026 09:30:00', '05/06/2026 10:15:00']));
    expect(r.success).toBe(true);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings![0]).toContain('1 trade is dated in the future');
  });

  it('does not warn about dates within broker-clock tolerance of now', () => {
    // "Tomorrow" can be legitimate when the broker's timezone runs ahead.
    const r = parseCSV(mk(['08/13/2026 01:00:00']));
    expect(r.warnings).toBeUndefined();
  });
});

describe('isEmptyExport — header row with no trade rows', () => {
  const header = '﻿Id,ContractName,EnteredAt,ExitedAt,EntryPrice,ExitPrice,Fees,PnL,Size,Type,TradeDay,TradeDuration,Commissions';

  it('flags a recognisable export that has no trades in it', () => {
    expect(isEmptyExport(header)).toBe(true);
    expect(isEmptyExport(header + '\r\n')).toBe(true);
    expect(parseCSV(header).errors[0]).toMatch(/at least a header row and one data row/);
  });

  it('does not flag a file with trade rows or a single-column file', () => {
    expect(isEmptyExport(header + '\n1,MGCZ6,09/09/2026 04:06:59 -05:00,09/09/2026 04:09:47 -05:00,4415.7,4415.9,7.1,-10,5,Short,09/09/2026,02:48.0,2.5')).toBe(false);
    expect(isEmptyExport('just some text')).toBe(false);
  });
});

describe('parseCSV — line endings', () => {
  // Some exports end lines with a bare carriage return. Splitting on "\n" alone
  // read the whole file as one header line and reported "no trades in it".
  const header = 'Id,ContractName,EnteredAt,ExitedAt,EntryPrice,ExitPrice,Fees,PnL,Size,Type,TradeDay,TradeDuration,Commissions';
  const row = '1,MNQZ6,10/20/2026 14:30:00 +00:00,10/20/2026 14:35:00 +00:00,20000,20010,0.74,20,1,Long,10/20/2026 00:00:00 -05:00,00:05:00,0';

  it('imports a file whose lines end with a bare carriage return', () => {
    const csv = header + '\r' + row + '\r';
    const r = parseCSV(csv);
    expect(r.success).toBe(true);
    expect(r.trades).toHaveLength(1);
    expect(isEmptyExport(csv)).toBe(false);
    expect(parseCSVHeaders(csv)).toHaveLength(13);
  });

  it('applies the same handling when columns are mapped by hand', () => {
    const csv = header + '\r' + row + '\r';
    const r = parseCSVWithMappings(csv, {
      symbol: 1, side: 9, openPrice: 4, closePrice: 5, quantity: 8, pnl: 7, openTime: 2, closeTime: 3,
    });
    expect(r.trades).toHaveLength(1);
  });
});

describe('parseCSV — broker headers seen in failed imports', () => {
  it('cTrader history: "Opening direction", "Entry price", "Closing price", "Net $"', () => {
    const csv = [
      'Symbol,Opening direction,Closing time (UTC+0),Entry price,Closing price,Closing quantity,Net $,Balance $',
      'EURUSD,Buy,14/10/2026 09:12:44.120,1.08500,1.08620,10000,11.20,1011.20',
      'XAUUSD,Sell,14/10/2026 13:40:02.500,2650.10,2655.30,1,-5.20,1006.00',
    ].join('\n');
    const r = parseCSV(csv);
    expect(r.success).toBe(true);
    expect(r.trades.map(t => [t.symbol, t.side, t.entryPrice, t.exitPrice, t.pnl])).toEqual([
      ['EURUSD', 'long', '1.08500', '1.08620', '11.2'],
      ['XAUUSD', 'short', '2650.10', '2655.30', '-5.2'],
    ]);
    expect(r.trades[0].pnlIsNet).toBe(true);
  });

  it('cTrader history in French', () => {
    const csv = [
      "Symbole,Sens d'ouverture,Heure de clôture,Cours d'entrée,Price de clôture,Quantité de clôture,$ nets,Solde $",
      'EURUSD,Achat,14/10/2026 09:12:44.120,1.08500,1.08620,10000,11.20,1011.20',
      'EURUSD,Vente,14/10/2026 10:02:10.000,1.08700,1.08600,10000,10.00,1021.20',
    ].join('\n');
    const r = parseCSV(csv);
    expect(r.success).toBe(true);
    expect(r.trades.map(t => [t.side, t.entryPrice, t.exitPrice, t.pnl])).toEqual([
      ['long', '1.08500', '1.08620', '11.2'],
      ['short', '1.08700', '1.08600', '10'],
    ]);
  });

  it('snake_case headers: entry price is not read from the opening time column', () => {
    const csv = [
      'ticket,opening_time_utc,closing_time_utc,type,lots,original_position_size,symbol,opening_price,closing_price,commission,swap,profit',
      '9001,2026-10-07T12:00:05.000Z,2026-10-07T13:15:40.000Z,buy,0.5,0.5,XAUUSD,2640.50,2648.20,-3.50,0,385.00',
    ].join('\n');
    const r = parseCSV(csv);
    expect(r.success).toBe(true);
    expect(r.trades[0]).toMatchObject({ symbol: 'XAUUSD', side: 'long', entryPrice: '2640.50', exitPrice: '2648.20', quantity: '0.5', pnl: '385' });
    expect(r.trades[0].entryDate).toContain('2026-10-07');
    expect(r.trades[0].exitDate).toContain('2026-10-07');
  });

  it('no Buy/Sell column: side is worked out from the prices and the P&L', () => {
    const csv = [
      'Symbol,Quantity,Entry DT,Entry Price,Exit DT,Exit Price,ProfitLoss',
      'ES,1,10/14/2026 09:31:00,5800.00,10/14/2026 09:45:00,5810.00,500.00',
      'ES,1,10/14/2026 10:05:00,5812.00,10/14/2026 10:20:00,5808.00,200.00',
      'NQ,1,10/15/2026 09:40:00,20100.00,10/15/2026 09:55:00,20090.00,-200.00',
    ].join('\n');
    const r = parseCSV(csv);
    expect(r.success).toBe(true);
    expect(r.trades.map(t => t.side)).toEqual(['long', 'short', 'long']);
    expect(r.trades[0].entryDate).toContain('2026-10-14');
  });

  it('still reports a missing Buy/Sell column when there is no P&L to infer it from', () => {
    const r = parseCSV('Symbol,Quantity,Entry Price,Exit Price\nES,1,5800,5810');
    expect(r.success).toBe(false);
    expect(r.errors.join(' ')).toMatch(/Missing required columns: .*side/);
  });
});
