import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as XLSX from 'xlsx';
import { parseCSV, validateCSVFile } from './csv-parser';

// Excel imports go through SheetJS (xlsx), which turns the first sheet back into
// CSV before the normal parser runs. Each real broker CSV in __fixtures__ is
// saved as an .xlsx workbook here, and the Excel path must produce exactly the
// same trades as the CSV path.
const FIXTURE_DIR = join(process.cwd(), 'src/utils/__fixtures__');

// jsdom's File has no arrayBuffer(); browsers do. Fill it in via FileReader.
if (!('arrayBuffer' in File.prototype)) {
  Object.defineProperty(File.prototype, 'arrayBuffer', {
    value(this: File) {
      return new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(this);
      });
    },
  });
}

function toXlsxFile(csv: string, name: string): File {
  // raw: keep every cell as the text the broker exported, so the comparison
  // tests SheetJS's read/write path rather than Excel's own type guessing.
  const sheetWorkbook = XLSX.read(csv, { type: 'string', raw: true });
  const bytes = XLSX.write(sheetWorkbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return new File([bytes], name, {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

describe('Excel import matches CSV import for real broker exports', () => {
  const files = readdirSync(FIXTURE_DIR).filter(f => f.toLowerCase().endsWith('.csv'));

  for (const file of files) {
    it(`${file} as .xlsx gives the same trades`, async () => {
      const csv = readFileSync(join(FIXTURE_DIR, file), 'utf8');
      const name = file.replace(/\.csv$/i, '.xlsx');

      const fromExcel = await validateCSVFile(toXlsxFile(csv, name));
      const viaExcel = parseCSV(fromExcel, { fileName: name });
      const viaCsv = parseCSV(csv, { fileName: name });

      expect(viaExcel.success, `errors: ${viaExcel.errors.join('; ')}`).toBe(true);
      expect(viaExcel.trades.length).toBeGreaterThan(0);
      expect(viaExcel.trades).toEqual(viaCsv.trades);
      expect(viaExcel.summary).toEqual(viaCsv.summary);
    });
  }

  it('rejects a corrupt .xlsx with a readable error', async () => {
    const junk = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3])], 'broken.xlsx');
    await expect(validateCSVFile(junk)).rejects.toThrow(/Failed to process file/);
  });
});
