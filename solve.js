// solve.js — makefun-diff 1.0.0's exact edit script and patch, re-implemented with integer
// line ids, typed-array Myers frontier and a compact choice trace. Same rule as the header of
// the house baseline (prefix/suffix trim, greedy Myers from the first lines, the deletion on a
// tie, no edge pruning), only the data structures differ.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;
const NEG = -2147483648;

/** A text cut after every "\n"; the last line has none when the text does not end in one. */
function toLines(text) {
  const lines = [];
  const n = text.length;
  let i = 0;
  while (i < n) {
    const j = text.indexOf('\n', i);
    if (j < 0) {
      lines.push(text.slice(i));
      break;
    }
    lines.push(text.slice(i, j + 1));
    i = j + 1;
  }
  return lines;
}

/** The edit script of A[a0..a1) into B[b0..b1) as runs [{kind, count}], deletion-favouring. */
function editRuns(A, B, a0, a1, b0, b1) {
  const oldLen = a1 - a0;
  const newLen = b1 - b0;
  const maxEdit = oldLen + newLen;
  const off = maxEdit + 1;
  const size = 2 * maxEdit + 3;
  let prev = new Int32Array(size).fill(NEG);
  let cur = new Int32Array(size).fill(NEG);

  // d = 0: the one path, extended over every line equal in both texts.
  let r = -1;
  let q = -1;
  while (r + 1 < oldLen && q + 1 < newLen && A[a0 + r + 1] === B[b0 + q + 1]) {
    r++;
    q++;
  }
  prev[off] = r;
  if (r + 1 >= oldLen && q + 1 >= newLen) return [];

  // The frontier after every d, so the winning path can be read back exactly: the snake of a
  // level is a guess, its start is the previous level's frontier value.
  const levels = [Int32Array.of(r)];
  let D = 0;
  outer: for (let d = 1; d <= maxEdit; d++) {
    const snap = new Int32Array(2 * d + 1);
    for (let k = -d; k <= d; k += 2) {
      const idx = off + k;
      const rR = prev[idx - 1];
      const rA = prev[idx + 1];
      const canRemove = rR !== NEG && rR + 1 < oldLen;
      const canAdd = rA !== NEG && rA - k < newLen;
      if (!canRemove && !canAdd) {
        cur[idx] = NEG;
        snap[k + d] = NEG;
        continue;
      }
      const byDeletion = canRemove ? rR + 1 : -2;
      const byInsertion = canAdd ? rA : -2;
      let rr;
      if (byDeletion >= byInsertion) {
        rr = rR + 1;
      } else {
        rr = rA;
      }
      let qq = rr - k;
      while (rr + 1 < oldLen && qq + 1 < newLen && A[a0 + rr + 1] === B[b0 + qq + 1]) {
        rr++;
        qq++;
      }
      cur[idx] = rr;
      snap[k + d] = rr;
      if (rr + 1 >= oldLen && qq + 1 >= newLen) {
        levels.push(snap);
        D = d;
        break outer;
      }
    }
    levels.push(snap);
    const swap = prev;
    prev = cur;
    cur = swap;
  }

  // Read the winning path back from the end: each level's snake start is the previous level's
  // frontier value on the diagonal this level's edit left, so no snake is guessed.
  const rev = [];
  let x = oldLen - 1;
  let y = newLen - 1;
  let d = D;
  while (d > 0) {
    const k = x - y;
    const pd = levels[d - 1];
    const lim = d - 1;
    const rR = k - 1 < -lim ? NEG : pd[k - 1 + lim];
    const rA = k + 1 > lim ? NEG : pd[k + 1 + lim];
    const canRemove = rR !== NEG && rR + 1 < oldLen;
    const canAdd = rA !== NEG && rA - k < newLen;
    const byDeletion = canRemove ? rR + 1 : -2;
    const byInsertion = canAdd ? rA : -2;
    const del = byDeletion >= byInsertion;
    const base = del ? rR + 1 : rA;
    const keep = x - base;
    if (keep > 0) rev.push(KEEP, keep);
    rev.push(del ? DELETE : INSERT, 1);
    const prevK = del ? k - 1 : k + 1;
    x = del ? rR : rA;
    y = x - prevK;
    d--;
  }
  if (x + 1 > 0) rev.push(KEEP, x + 1);

  const runs = [];
  for (let i = rev.length - 2; i >= 0; i -= 2) {
    const kind = rev[i];
    const count = rev[i + 1];
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else runs.push({ kind, count });
  }
  return runs;
}

/** A patch line: the op, the line, its newline, and a "%" line when the line had none. */
function written(out, op, line) {
  if (line.charCodeAt(line.length - 1) === 10) out.push(op + line);
  else out.push(op + line + '\n%\n');
}

/** make.fun's own patch of old into new (makefun-diff 1.0.0's rule). */
export function diffPatch(oldText, newText) {
  const a = toLines(oldText);
  const b = toLines(newText);
  const n = a.length;
  const m = b.length;

  // One id per distinct line, so the search compares integers.
  const ids = new Map();
  const A = new Int32Array(n);
  const B = new Int32Array(m);
  for (let i = 0; i < n; i++) {
    let id = ids.get(a[i]);
    if (id === undefined) {
      id = ids.size;
      ids.set(a[i], id);
    }
    A[i] = id;
  }
  for (let i = 0; i < m; i++) {
    let id = ids.get(b[i]);
    if (id === undefined) {
      id = ids.size;
      ids.set(b[i], id);
    }
    B[i] = id;
  }

  let prefix = 0;
  while (prefix < n && prefix < m && A[prefix] === B[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && A[n - 1 - suffix] === B[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  const mid = editRuns(A, B, prefix, n - suffix, prefix, m - suffix);
  for (const r of mid) runs.push(r);
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // Change runs: a stretch of deletions and insertions between two kept lines.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // Hunks: change runs at most 2 * 3 kept lines apart share one.
  const CONTEXT = 3;
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prevChange = h === undefined ? undefined : h[h.length - 1];
    if (prevChange !== undefined && c.o - (prevChange.o + prevChange.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = ['makefun-diff/1 old=' + n + ' new=' + m + ' hunks=' + hunks.length + ' deleted=' + deleted + ' inserted=' + inserted + '\n'];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = first.o - CONTEXT > 0 ? first.o - CONTEXT : 0;
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const outLen = out.length;
    out.push('@ ' + (oldStart + 1) + ' ' + (oldEnd - oldStart) + ' ' + (newStart + 1) + ' ' + (last.p + last.ins + after - newStart) + '\n');
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) written(out, '=', a[at]);
      for (let i = 0; i < c.dels; i++) written(out, '-', a[c.o + i]);
      for (let i = 0; i < c.ins; i++) written(out, '+', b[c.p + i]);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) written(out, '=', a[at]);
    void outLen;
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  return diffPatch(input.old, input.new);
}
