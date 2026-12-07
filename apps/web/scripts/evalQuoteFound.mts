/**
 * Phase 3 eval (plan §5.4): for every validated citation in services/ai/eval/out/answers.jsonl,
 * is its quote found on the pdf.js text layer of the cited pages? Uses the same text items the
 * viewer's TextLayer gets (page.getTextContent() with default options, like streamTextContent())
 * and the viewer's own matcher (findQuote), so the result is the viewer's real highlight rate.
 *
 *   npx tsx apps/web/scripts/evalQuoteFound.mts   (from the repo root)
 *
 * Reads the contract PDFs from EVAL_CONTRACTS_DIR (default E:\documents\CounselFlow\eval-contracts);
 * writes services/ai/eval/out/quote_found.json (not committed: it holds contract text).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDocument, type PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { findQuote } from '../src/features/document-viewer/quoteMatch.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const EVAL = path.join(ROOT, 'services', 'ai', 'eval');
const CONTRACTS_DIR =
  process.env.EVAL_CONTRACTS_DIR ?? 'E:\\documents\\CounselFlow\\eval-contracts';

interface Citation {
  marker: number;
  pageStart: number;
  pageEnd: number;
  quote: string;
}
interface AnswerRow {
  id: string;
  done?: { citations: Citation[] };
}

const contracts = (
  JSON.parse(readFileSync(path.join(EVAL, 'contracts.json'), 'utf8')) as {
    contracts: { id: string; file: string }[];
  }
).contracts;
const questions = (
  JSON.parse(readFileSync(path.join(EVAL, 'questions.json'), 'utf8')) as {
    questions: { id: string; contract: string }[];
  }
).questions;
const rows = readFileSync(path.join(EVAL, 'out', 'answers.jsonl'), 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line) as AnswerRow);

const documents = new Map<string, PDFDocumentProxy>();
async function documentFor(contractId: string): Promise<PDFDocumentProxy> {
  const cached = documents.get(contractId);
  if (cached) return cached;
  const file = contracts.find((c) => c.id === contractId)?.file;
  if (!file) throw new Error(`unknown contract ${contractId}`);
  const data = new Uint8Array(readFileSync(path.join(CONTRACTS_DIR, file)));
  const pdf = await getDocument({ data }).promise;
  documents.set(contractId, pdf);
  return pdf;
}

const pageItems = new Map<string, string[]>();
async function itemsOf(contractId: string, pageNumber: number): Promise<string[]> {
  const key = `${contractId}:${pageNumber}`;
  const cached = pageItems.get(key);
  if (cached) return cached;
  const page = await (await documentFor(contractId)).getPage(pageNumber);
  const content = await page.getTextContent();
  const items = content.items.flatMap((item) => ('str' in item ? [item.str] : []));
  pageItems.set(key, items);
  return items;
}

const results: Record<string, { marker: number; found: boolean; page: number | null }[]> = {};
for (const row of rows) {
  if (!row.done) continue;
  const contractId = questions.find((q) => q.id === row.id)?.contract;
  if (!contractId) continue;
  results[row.id] = [];
  for (const c of row.done.citations) {
    let page: number | null = null;
    for (let p = c.pageStart; p <= c.pageEnd && page === null; p += 1) {
      if (findQuote(await itemsOf(contractId, p), c.quote)) page = p;
    }
    results[row.id]?.push({ marker: c.marker, found: page !== null, page });
  }
}
writeFileSync(path.join(EVAL, 'out', 'quote_found.json'), JSON.stringify(results, null, 2));
const all = Object.values(results).flat();
console.log(`quotes found on the text layer: ${all.filter((r) => r.found).length}/${all.length}`);
