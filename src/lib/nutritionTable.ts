import type { OcrLine } from './ocr.types';

// Pairs nutrient names with their amounts by what every Korean label has in common, not by guessing one tilt
// for the whole photo: sodium and cholesterol are printed in mg and the others in g, the printed % must agree
// with the amount, rows keep their order, and the drift between neighbouring rows changes only gradually.

/** Daily reference values of Korean labels (the 100 % amounts), in each nutrient's own unit:
 * 식품등의 표시기준 1일 영양성분 기준치. Every pair of amount and percentage on a real label was checked against these. */
const dailyValues: Record<string, number> = { A002: 2000, A003: 324, A004: 100, A005: 54, A007: 15, A008: 300, A009: 55, D005: 25 };
const vitaminAndMineralValues: Record<string, number> = {
  B001: 15, B004: 30, B005: 1.2, B006: 1.4, B007: 1.5, B008: 2.4, B009: 100, B010: 400, B012: 5, C001: 700, C004: 10, C007: 11, C016: 70,
  F001: 0.8, F002: 315, F003: 3, F004: 25, F006: 55, F007: 8.5, F009: 150, F010: 700, F011: 12, F012: 3500, F013: 700, F014: 30,
};
/** More than twice a day's vitamins or minerals: normal for a supplement, but also what a lost decimal point looks like. */
export const exceedsTwoDays = (code: string | undefined, value: number) => value > 2 * (vitaminAndMineralValues[code ?? ''] ?? Infinity);
/** Whether a printed percentage fits an amount, allowing for the rounding of both. undefined: cannot tell. */
export function agreesWithPercent(code: string | undefined, value: number, percent: number): boolean | undefined {
  const other = vitaminAndMineralValues[code ?? ''];
  if (other && Number.isFinite(value) && Number.isFinite(percent)) {
    // Vitamins and minerals are printed with as many decimals as they need, so the last printed digit is what was rounded.
    const step = 10 ** -(String(value).split('.')[1]?.length ?? 0) / 2;
    return Math.abs(percent - value / other * 100) <= 1 + Math.min(step / other * 100, percent * 0.2 + 1);
  }
  const daily = dailyValues[code ?? ''];
  if (!daily || !Number.isFinite(value) || !Number.isFinite(percent)) return undefined;
  const rounding = (value >= 5 ? 0.5 : 0.05) * (daily >= 300 && code !== 'A003' ? 5 : 1);
  return Math.abs(percent - value / daily * 100) <= 1 + rounding / daily * 100;
}

export type TableName = { line: OcrLine; code?: string; unit?: string };
type Amount = { line: OcrLine; value: number; unit?: string; percent?: number };
/** unsure: the row above or below lost its name or amount and nothing confirms that this one belongs here. */
export type TableRow = { name: TableName; amount: OcrLine; percent?: OcrLine; unsure?: boolean };
const number = '(\\d[\\d.,]*|[Oo](?=\\s*(?:m?g|%|$)))';
const amountPattern = new RegExp(`^[<>≤≥]?\\s*${number}\\s*(kcal|kj|mg|㎎|μg|µg|㎍|g|(?!ml|kg|iu)[a-zμ]{1,3}(?![a-z]))?(?:\\s*(?:RAE|RE|DFE|NE|[αa]-?\\s*TE)(?![a-z]))?\\s*(?:미만|이하|초과|이상)?(?:\\s*\\(?\\s*${number}\\s*%\\s*\\)?)?$`, 'i');
const percentPattern = new RegExp(`^\\(?\\s*${number}\\s*%\\s*\\)?$`);
const toNumber = (s: string) => Number(s.replace(/[Oo]/g, '0').replace(/,/g, ''));
const known = new Set(['kcal', 'kj', 'mg', 'μg', 'g']);
const unitOf = (s: string | undefined) => { const unit = spelledUnit(s); return unit && known.has(unit) ? unit : undefined; };
const spelledUnit = (s: string | undefined) => s ? ({ '㎎': 'mg', 'µg': 'μg', '㎍': 'μg' } as Record<string, string>)[s.toLowerCase()] ?? s.toLowerCase() : undefined;
export const isPercent = (text: string) => percentPattern.test(text.normalize('NFKC').trim());
export function readAmount(line: OcrLine): Amount | undefined {
  const text = line.text.normalize('NFKC').trim();
  if (isPercent(text)) return undefined;
  const m = amountPattern.exec(text);
  return m ? { line, value: toNumber(m[1]), unit: unitOf(m[2]), percent: m[3] === undefined ? undefined : toNumber(m[3]) } : undefined;
}
const cx = (l: OcrLine) => l.bounds.x + l.bounds.width / 2, cy = (l: OcrLine) => l.bounds.y + l.bounds.height / 2;
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

const percentOf = (l: OcrLine) => toNumber(percentPattern.exec(l.text.normalize('NFKC').trim())![1]);
/** true: the printed percentage confirms this nutrient. A "g" read as 9 ("219" for 21 g) still counts. */
function confirms(code: string | undefined, amount: Amount, percent: number): boolean | undefined {
  const misread = !amount.unit && /9$/.test(String(amount.value)) ? Number(String(amount.value).slice(0, -1)) : NaN;
  return agreesWithPercent(code, misread, percent) || agreesWithPercent(code, amount.value, percent);
}
/** Evidence from content: negative supports the pair, positive speaks against it. */
function contentCost(name: TableName, amount: Amount, percents: number[]): number {
  let cost = 0;
  if (name.unit && amount.unit) cost += amount.unit !== name.unit ? 3 : name.unit === 'g' ? -0.3 : -1.5;
  const verdicts = (amount.percent !== undefined ? [amount.percent] : percents).map(pct => ({ pct, ok: confirms(name.code, amount, pct) }));
  if (verdicts.some(v => v.ok && v.pct > 0)) cost -= 3;
  else if (verdicts.some(v => v.ok)) cost -= 0.3;
  else if (verdicts.some(v => v.ok === false)) cost += amount.percent !== undefined ? 2 : 1;
  return cost;
}

/** One column of names with the amounts to its right: the cheapest order-preserving pairing of all rows at once. */
export function pairTable(names: TableName[], lines: OcrLine[]): { rows: TableRow[]; slope: number; reliable: boolean } {
  const none = { rows: [], slope: 0, reliable: true };
  const column = [...names].sort((a, b) => cy(a.line) - cy(b.line));
  if (column.length < 2) return none;
  const gaps = column.slice(1).map((n, i) => cy(n.line) - cy(column[i].line)).filter(g => g > 0), pitch = median(gaps);
  if (!(pitch > 0)) return none;
  const nameRight = median(column.map(n => cx(n.line)));
  let amounts = lines.map(readAmount).filter((a): a is Amount => !!a && cx(a.line) > nameRight);
  // Two columns of amounts (per 100 g and per serving): pair the one next to the names.
  const xs = amounts.filter(a => a.unit).map(a => cx(a.line)).sort((a, b) => a - b);
  const split = xs.findIndex((x, i) => i > 0 && x - xs[i - 1] > 0.08 && i >= column.length * 0.5 && xs.length - i >= column.length * 0.5);
  const unitX = split > 0 ? xs.slice(0, split) : xs;
  if (!unitX.length) return none;
  const spread = Math.max(0.05, median(amounts.map(a => a.line.bounds.width)));
  amounts = amounts.filter(a => cx(a.line) >= unitX[0] - spread && cx(a.line) <= unitX[unitX.length - 1] + spread).sort((a, b) => cy(a.line) - cy(b.line));
  const percents = lines.filter(l => isPercent(l.text) && cx(l) > unitX[0]);
  const slopeOf = (n: TableName, a: Amount) => (cy(a.line) - cy(n.line)) / Math.max(0.02, cx(a.line) - cx(n.line));
  // Percentages printed further out on the same row; a curved bag bends the row, so neighbours stay candidates here.
  const percentsNear = (n: TableName, a: Amount) => {
    const slope = slopeOf(n, a);
    return percents.filter(p => cx(p) > cx(a.line) && Math.abs(cy(p) - cy(a.line) - slope * (cx(p) - cx(a.line))) < pitch * 1.6).map(percentOf);
  };
  type Cell = { cost: number; from?: [number, number] };
  const table: (Cell | undefined)[][] = column.map(() => []);
  const skipName = 1.2, skipAmount = 1;
  let best = { cost: Infinity, at: undefined as [number, number] | undefined };
  column.forEach((n, i) => amounts.forEach((a, j) => {
    const slope = slopeOf(n, a), drift = Math.abs(cy(a.line) - cy(n.line)) / pitch;
    if (Math.abs(slope) > 0.45) return;
    const own = contentCost(n, a, percentsNear(n, a)) + drift * 0.25;
    let cell: Cell = { cost: own + i * skipName + j * skipAmount };
    for (let pi = 0; pi < i; pi++) for (let pj = 0; pj < j; pj++) {
      const previous = table[pi][pj];
      if (!previous) continue;
      const bend = Math.abs(slope - slopeOf(column[pi], amounts[pj])) * Math.abs(cx(a.line) - cx(n.line)) / pitch / Math.max(1, (i - pi) * 0.7);
      const cost = previous.cost + own + (i - pi - 1) * skipName + (j - pj - 1) * skipAmount + bend * 4;
      if (cost < cell.cost) cell = { cost, from: [pi, pj] };
    }
    table[i][j] = cell;
    const total = cell.cost + (column.length - 1 - i) * skipName + (amounts.length - 1 - j) * skipAmount;
    if (total < best.cost) best = { cost: total, at: [i, j] };
  }));
  const pairs: { name: TableName; amount: Amount; slope: number }[] = [];
  for (let at = best.at; at; at = table[at[0]][at[1]]!.from) {
    const name = column[at[0]], amount = amounts[at[1]];
    pairs.unshift({ name, amount, slope: slopeOf(name, amount) });
  }
  const printed = alignPercents(pairs, percents, pitch);
  const evidence = pairs.map(({ name, amount }, i) => contentCost(name, amount, printed[i] ? [percentOf(printed[i])] : []));
  const paired = new Set(pairs.map(p => p.name));
  const rows = pairs.map(({ name, amount }, i) => {
    const at = column.indexOf(name), beside = [column[at - 1], column[at + 1]].filter(Boolean);
    return { name, amount: amount.line, percent: printed[i], unsure: evidence[i] > -1.5 && beside.some(n => !paired.has(n) || Math.abs(cy(n.line) - cy(name.line)) > pitch * 1.5) };
  });
  const slopes = pairs.map(p => p.slope), drifts = pairs.map(p => Math.abs(cy(p.amount.line) - cy(p.name.line)) / pitch);
  let support = 0, against = 0;
  evidence.forEach(cost => { if (cost <= -1.5) support++; else if (cost > 0) against++; });
  // Without support from units or percentages only an obviously level table is trusted.
  const reliable = against ? support > against : support > 0 || median(drifts) < 0.35;
  return { rows, slope: median(slopes), reliable };
}

/** Percentages for names and amounts that were read together in one box, so a misread digit can be noticed. */
export function percentsBeside(entries: { name: TableName; text: string }[], lines: OcrLine[]): Map<OcrLine, OcrLine> {
  const pairs = entries.map(({ name, text }) => ({ name, amount: readAmount({ ...name.line, text }), slope: 0 }))
    .filter((p): p is { name: TableName; amount: Amount; slope: number } => !!p.amount && p.amount.percent === undefined)
    .sort((a, b) => cy(a.name.line) - cy(b.name.line));
  const gaps = pairs.slice(1).map((p, i) => cy(p.name.line) - cy(pairs[i].name.line)).filter(g => g > 0), pitch = median(gaps), result = new Map<OcrLine, OcrLine>();
  if (!(pitch > 0) || pairs.length < 3) return result;
  const printed = alignPercents(pairs, lines.filter(l => isPercent(l.text)), pitch);
  // Trust the column only when most rows agree with it; then a row that does not agree was misread.
  const agree = pairs.filter((p, i) => printed[i] && confirms(p.name.code, p.amount, percentOf(printed[i]))).length, paired = printed.filter(Boolean).length;
  if (agree >= 2 && agree * 2 > paired) pairs.forEach((p, i) => { if (printed[i]) result.set(p.name.line, printed[i]); });
  return result;
}

/** The same order-preserving pairing for the percentage column. Rows such as trans fat have no percentage. */
function alignPercents(pairs: { name: TableName; amount: Amount; slope: number }[], percents: OcrLine[], pitch: number): (OcrLine | undefined)[] {
  const result: (OcrLine | undefined)[] = pairs.map(() => undefined);
  const rows = pairs.map((p, i) => ({ ...p, i })).filter(p => p.amount.percent === undefined), marks = [...percents].sort((a, b) => cy(a) - cy(b));
  type Cell = { cost: number; from?: [number, number] };
  const table: (Cell | undefined)[][] = rows.map(() => []);
  let best = { cost: Infinity, at: undefined as [number, number] | undefined };
  const offset = (r: typeof rows[number], p: OcrLine) => (cy(p) - cy(r.amount.line) - r.slope * (cx(p) - cx(r.amount.line))) / pitch;
  rows.forEach((r, i) => marks.forEach((p, j) => {
    const off = offset(r, p);
    if (cx(p) <= cx(r.amount.line) || Math.abs(off) > 2) return;
    const ok = confirms(r.name.code, r.amount, percentOf(p)), own = Math.abs(off) * 0.6 + (ok ? percentOf(p) > 0 ? -3 : -0.3 : ok === false ? 1.2 : 0);
    let cell: Cell = { cost: own + i * 0.8 + j };
    for (let pi = 0; pi < i; pi++) for (let pj = 0; pj < j; pj++) {
      const previous = table[pi][pj];
      if (!previous) continue;
      const cost = previous.cost + own + (i - pi - 1) * 0.8 + (j - pj - 1) + Math.abs(off - offset(rows[pi], marks[pj])) * 2;
      if (cost < cell.cost) cell = { cost, from: [pi, pj] };
    }
    table[i][j] = cell;
    const total = cell.cost + (rows.length - 1 - i) * 0.8 + (marks.length - 1 - j);
    if (total < best.cost) best = { cost: total, at: [i, j] };
  }));
  for (let at = best.at; at; at = table[at[0]][at[1]]!.from) result[rows[at[0]].i] = marks[at[1]];
  return result;
}
