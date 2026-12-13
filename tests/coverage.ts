// Coverage of the query corpus (tests/fixtures/corpus.json): how many queries that Bases can express are converted.
// `npm run coverage` prints the table; `npm run coverage -- --write` stores today's output as the expected one (review the diff).
import { readFileSync, writeFileSync } from 'node:fs';

import { convertQuery } from '../src/convert.ts';
import type { Conversion } from '../src/convert.ts';

export interface CorpusEntry {
  id: string;
  dql: string;
  /** True when Bases can express the query (checked against help.obsidian.md, not the converter). */
  expressible: boolean;
  /** Why Bases cannot express it. */
  why?: string;
  /** The expected base block, for an expressible query. */
  yaml?: string;
}

export const CORPUS_PATH = new URL('./fixtures/corpus.json', import.meta.url);
export const TARGET = 0.85;

export function loadCorpus(): CorpusEntry[] {
  return JSON.parse(readFileSync(CORPUS_PATH, 'utf8')) as CorpusEntry[];
}

export function coverage(corpus: CorpusEntry[]): { expressible: number; converted: number; share: number; rows: Array<CorpusEntry & { c: Conversion }> } {
  const rows = corpus.map((e) => ({ ...e, c: convertQuery(e.dql) }));
  const ex = rows.filter((r) => r.expressible);
  const converted = ex.filter((r) => r.c.status !== 'none').length;
  return { expressible: ex.length, converted, share: ex.length ? converted / ex.length : 1, rows };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const corpus = loadCorpus();
  const { expressible, converted, share, rows } = coverage(corpus);
  if (process.argv.includes('--write')) {
    for (const e of corpus) {
      const c = convertQuery(e.dql);
      if (e.expressible && c.yaml) e.yaml = c.yaml;
    }
    writeFileSync(CORPUS_PATH, JSON.stringify(corpus, null, 2) + '\n');
  }
  const mark = { full: 'converted', partly: 'converted, with notes', none: 'not converted' };
  for (const r of rows) {
    console.log(`${r.expressible ? 'expressible' : 'not in Bases'}  ${mark[r.c.status].padEnd(22)} ${r.id}${r.c.status === 'none' ? `  (${r.c.reasons[0]})` : ''}`);
  }
  const full = rows.filter((r) => r.expressible && r.c.status === 'full').length;
  console.log(`\n${rows.length} queries, ${expressible} expressible in Bases: ${converted} converted (${full} exact), ${Math.round(share * 100)} % (target ${TARGET * 100} %).`);
  if (share < TARGET) process.exitCode = 1;
}
