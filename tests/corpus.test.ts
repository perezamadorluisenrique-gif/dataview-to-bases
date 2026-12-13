// The query corpus: every expressible query converts to the reviewed block, every other one says why and what to do.
import test from 'node:test';
import assert from 'node:assert/strict';

import { convertQuery } from '../src/convert.ts';
import { TARGET, coverage, loadCorpus } from './coverage.ts';

const corpus = loadCorpus();

test('the corpus has 60 queries with unique ids, and each one that Bases cannot express says why', () => {
  assert.equal(corpus.length, 60);
  assert.equal(new Set(corpus.map((e) => e.id)).size, corpus.length);
  for (const e of corpus) assert.ok(e.expressible || e.why, e.id);
});

test(`at least ${TARGET * 100} % of the queries Bases can express are converted`, () => {
  const { share, rows } = coverage(corpus);
  const missed = rows.filter((r) => r.expressible && r.c.status === 'none').map((r) => `${r.id}: ${r.c.reasons[0]}`);
  assert.ok(share >= TARGET, `coverage ${Math.round(share * 100)} %\n${missed.join('\n')}`);
});

for (const e of corpus) {
  test(`corpus ${e.id}`, () => {
    const c = convertQuery(e.dql);
    if (!e.expressible) {
      assert.equal(c.status, 'none', `${e.id} converted, but the corpus says Bases cannot express it: ${e.why}`);
    }
    if (c.status === 'none') {
      assert.ok(c.reasons.length, 'a reason');
      assert.equal(c.advice?.length, c.reasons.length, 'one line of advice per reason');
      return;
    }
    assert.equal(c.yaml, e.yaml);
  });
}
