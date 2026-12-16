import rules from '../data/korean_nutrition_rules_v1.json';
import { nutritionRegex } from './nutritionRegex';
import { agreesWithPercent, exceedsTwoDays, pairTable, percentsBeside, readAmount, type TableRow } from './nutritionTable';
import type { OcrLine } from './ocr.types';
import type { NutritionBasis, NutritionLabelResult, NutritionValue } from './nutrition.types';

// Shared Korean nutrition-label parser (ported from the removed Swift NutritionScanKit). OCR adapters return only text and TOP-left bounds.
type Entry = typeof rules.nutrients[number];
type Value = NutritionValue & { printedUnitQualifier?: string; match?: string; candidates?: string[] };
type Basis = NutritionBasis & { resolution?: string; quantityFromPackage?: boolean };
type Package = NonNullable<NutritionLabelResult['package']> & { unitQuantity?: string; unitQuantityUnit?: string; unitWord?: string; unitCount?: string };
const core = Array.from({ length: 9 }, (_, i) => `A00${i + 1}`);
const normalize = (s: string) => s.normalize('NFKC').replace(/[\s·ㆍᆞ‧∙•\-‐‑–—_]/g, '').toLowerCase();
const canon = (s = '') => (({ ml: 'mL', l: 'L', kj: 'kJ', 'µg': 'μg', iu: 'IU' } as Record<string, string>)[s.normalize('NFKC').toLowerCase()] ?? s.normalize('NFKC').toLowerCase());
const dec = (s: string) => s.replace(/,/g, '');
const num = '(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?';
const rx = nutritionRegex;
const title = /영\s*양\s*정\s*보|영\s*양\s*성\s*분\s*표?|영양\s*[·ㆍ]?\s*기능\s*정보/;
const entries = new Map(rules.nutrients.map(e => [e.code, e]));
const aliases = new Map(rules.nutrients.flatMap(e => e.aliases.map(a => [a.key, e] as const)));
const jamo = (s: string) => Array.from(s).flatMap(c => {
  const i = c.charCodeAt(0) - 0xac00;
  if (i < 0 || i > 11171) return [c];
  return ['ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'[Math.floor(i / 588)], 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'[Math.floor(i % 588 / 28)], (' ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ'[i % 28] ?? '').trim()].filter(Boolean);
});
function distance(a: string[], b: string[]) {
  let previous = b.map((_, i) => i + 1); previous.unshift(0);
  a.forEach((x, i) => { const next = [i + 1]; b.forEach((y, j) => next.push(Math.min(previous[j + 1] + 1, next[j] + 1, previous[j] + (x === y ? 0 : 1)))); previous = next; });
  return previous[b.length];
}
/** "총 내용량" decides both the total content and the basis, so one misread letter ("총 내용랑", "충 내용량") must not lose it.
 * "단위 내용량" is a different term: its first syllable is nowhere near 총. */
function repairTotal(text: string): string {
  return text.normalize('NFKC').replace(/([가-힣])\s*([가-힣])\s*([가-힣])\s*([가-힣])(?=\s*(?:당(?![가-힣])|[\d(:]|$))/g, (all: string, a: string, b: string, c: string, d: string) =>
    all.replace(/\s/g, '') !== '총내용량' && distance(jamo(a), jamo('총')) <= 1 && distance(jamo(b + c + d), jamo('내용량')) <= 2 ? '총 내용량' : all);
}
/** μ is seldom read as μ: "6 ug", "6 pg", "6 μ9". No Korean label uses the units those letters would mean. */
const repairMicro = (text: string) => text.normalize('NFKC').replace(/(\d\s*)[uμцpyj]\s?[gq9](?![a-z0-9])/gi, '$1μg').replace(/([a-zμ]\s*)[a@]\s?-\s?TE(?![a-z])/gi, '$1α-TE');
/** Two table columns printed close together can be read as one box: "226% 지방". Cut it before the second name. */
function splitColumns(line: OcrLine): OcrLine[] {
  const cut = findSecondName(line.text);
  if (cut < 0) return [line];
  const share = cut / line.text.length, b = line.bounds;
  return [{ ...line, text: line.text.slice(0, cut).trim(), bounds: { ...b, width: b.width * share } },
    ...splitColumns({ ...line, text: line.text.slice(cut).trim(), bounds: { ...b, x: b.x + b.width * share, width: b.width * (1 - share) } })];
}
function findSecondName(text: string): number {
  for (const m of text.matchAll(/(?:\d\s*(?:mg|g|%|9)?|kcal)\s+([가-힣]{2,6}(?:\s[가-힣]{2})?)(?=\s*(?:\d|$))/gi)) {
    const at = m.index! + m[0].length - m[1].length, entry = aliases.get(normalize(m[1]));
    if (entry && core.includes(entry.code)) return at;
  }
  return -1;
}
/** Stray marks around a name, such as table lines read as ")" or a lone syllable: "영 포화지방", "트랜스지방 )". */
function cleanName(name: string): string {
  if (aliases.has(normalize(name))) return name;
  const bare = name.replace(/^[^가-힣a-zα-ω0-9]+|[^가-힣a-zα-ω0-9)]+$/gi, '').replace(/^([^()]*)\)$/, '$1').trim();
  if (aliases.has(normalize(bare))) return bare;
  const rest = bare.replace(/^(?:[가-힣]\s+)+/, '');
  return rest !== bare && aliases.has(normalize(rest)) ? rest : bare || name;
}
function matchName(name: string): { entry?: Entry; match: string; candidates: string[] } {
  const key = normalize(name), exact = aliases.get(key);
  const ambiguous = rules.ambiguous_terms.find(t => t.key === key);
  if (ambiguous) return { match: 'ambiguous', candidates: [...ambiguous.codes_in_dictionary, ...ambiguous.codes_outside_dictionary] };
  if (exact) return { entry: exact, match: 'exact', candidates: [] };
  const p = rules.fuzzy_policy, chars = jamo(key), signature = (s: string) => s.replace(/[^a-z0-9]/g, '');
  if (chars.length < p.min_jamo_length) return { match: 'unmatched', candidates: [] };
  const ranked = rules.nutrients.map(entry => ({ entry, distance: Math.min(...entry.aliases.filter(a => !p.require_identical_digits_and_latin || signature(a.key) === signature(key)).map(a => distance(chars, jamo(a.key)))) }));
  for (const t of rules.ambiguous_terms) ranked.push({ entry: { ...rules.nutrients[0], code: [...t.codes_in_dictionary, ...t.codes_outside_dictionary].join('|'), fuzzy_allowed: false }, distance: signature(t.key) === signature(key) ? distance(chars, jamo(t.key)) : Infinity });
  ranked.sort((a, b) => a.distance - b.distance || a.entry.code.localeCompare(b.entry.code));
  const top = ranked[0];
  if (!top || !top.entry.fuzzy_allowed || top.distance > Math.min(p.max_distance, Math.max(1, Math.floor(chars.length * p.max_distance_ratio)))) return { match: 'unmatched', candidates: [] };
  const close = ranked.filter(r => r.distance - top.distance < p.min_margin_to_second_best);
  return close.length > 1 ? { match: 'ambiguous', candidates: close.flatMap(r => r.entry.code.split('|')) } : { entry: top.entry, match: 'suggested', candidates: [] };
}
function blank(e: Entry): Value {
  return { code: e.code, name: e.name_ko, unit: canon(e.unit), unitQualifier: e.unit_qualifier ?? undefined, state: 'not_detected', needsReview: true, reviewReasons: ['사진에서 찾지 못함(미표시인지 인식 실패인지 확인)'], notices: [], alternatives: [] };
}
// "1일 영양성분 기준치에 대한 비율" is a column heading or footnote, never the table title.
// A name may end in digits (비타민 B12), so the whole text is compared before it is cut at a number.
const isNutrientName = (text: string) => matchName(cleanName(text.normalize('NFKC'))).entry !== undefined;
const hasTitle = (s: string) => title.test(s.replace(/(?:1\s*일\s*)?영\s*양\s*성\s*분\s*기\s*준\s*치|1\s*일\s*영\s*양\s*성\s*분/g, ' '));
const pureAmount = /^[<>≤≥]?\s*[\dOo][\dOo.,]*\s*(?:kcal|kj|mg|ml|μg|µg|㎍|㎎|㎉|㎖|g|%)(?:\s*(?:RAE|RE|DFE|NE|α-TE))?(?:\s*(?:미만|이하|초과|이상))?$/i;
/** A nutrient name standing alone or beside its amount. Names inside an ingredient sentence, such as
 * "당알코올(자일리톨 10.1%) 함유", do not mark the nutrition table. */
function containsNutrient(text: string) {
  if (isNutrientName(text)) return true;
  return text.normalize('NFKC').split(/[<>≤≥]?\s*[\dOo][\dOo.,]*\s*(?:kcal|kj|mg|ml|μg|g|%)?/i)
    .map(part => part.replace(/^[\s:|,.()·ㆍ-]+|[\s:|,.(·ㆍ-]+$/g, '')).some(part => part !== '' && matchName(part).entry !== undefined);
}
/** The footnote about the 2,000 kcal reference is not part of the table; keep only what is printed before it. */
function withoutFootnote(text: string): string {
  const note = /기준\s*이므로|다를\s*수|개인의\s*필요|필요\s*열량|기준치.*2,?000\s*kcal|비율\s*\(\s*%\s*\)\s*[은는]/.exec(text);
  if (!note) return text;
  const start = text.search(/[*※]?\s*(?:1\s*일\s*)?(?:영\s*양\s*성\s*분\s*)?기\s*준\s*치|(?:2,?000\s*kcal\s*)?기준\s*이므로|개인의|필요\s*열량|따라\s*다를|다를\s*수/);
  return start < 0 ? '' : text.slice(0, start).trim();
}
/** One box holding a whole entry such as "나트륨 10 mg 1 %" needs no row matching at all. */
function isCompleteEntry(text: string): boolean {
  const m = /^\s*([가-힣][가-힣\s]*?)\s*[:|(]?\s*[<>≤≥]?\s*[\dOo][\dOo.,]*\s*(?:kcal|kj|mg|ml|μg|µg|㎍|㎎|㎉|㎖|g)(?![a-z])\s*\)?\s*(?:미만|이하|초과|이상)?\s*\(?\s*(?:[\dOo.]+\s*%)?\s*\)?\s*$/i.exec(text.normalize('NFKC'));
  return !!m && matchName(m[1]).entry !== undefined;
}
const middle = (l: OcrLine) => ({ x: l.bounds.x + l.bounds.width / 2, y: l.bounds.y + l.bounds.height / 2 });
const medianOf = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
const tableOrder: Record<string, number> = { A001: 0, A002: 1, A003: 2, A004: 3, D005: 3, A005: 4, A006: 5, A007: 5, A008: 6, A009: 7 };
/** A creased or glaring name is recovered only when its place in the table, its unit, its percentage and what is left
 * of the letters all point to a single nutrient that is not printed elsewhere. */
function restoreName(rows: TableRow[], index: number): TableRow['name'] {
  const row = rows[index], amount = readAmount(row.amount), percent = amount?.percent ?? (row.percent ? Number(row.percent.text.replace(/[^\d.]/g, '')) : NaN);
  const rank = (code?: string) => code === undefined ? undefined : tableOrder[code];
  const above = rows.slice(0, index).map(r => rank(r.name.code)).filter((r): r is number => r !== undefined).pop() ?? 0;
  const below = rows.slice(index + 1).map(r => rank(r.name.code)).find(r => r !== undefined) ?? 8;
  const letters = jamo(normalize(row.name.line.text));
  const fits = core.filter(code => code !== 'A001' && !rows.some(r => r.name.code === code) && tableOrder[code] >= above && tableOrder[code] <= below).map(code => {
    const entry = entries.get(code)!, name = jamo(normalize(entry.name_ko));
    return { entry, alike: 1 - distance(letters, name) / Math.max(letters.length, name.length), agrees: amount && agreesWithPercent(code, amount.value, percent) };
  }).filter(f => (!amount?.unit || amount.unit === canon(f.entry.unit)) && f.agrees !== false && f.alike >= 0.35);
  if (fits.length !== 1 || !(fits[0].alike >= 0.6 || (fits[0].agrees && percent > 0))) return row.name;
  return { code: fits[0].entry.code, unit: canon(fits[0].entry.unit), line: { ...row.name.line, text: fits[0].entry.name_ko } };
}
/** Two or three tables side by side: every column of names starts at its own left edge and has several rows. */
function tableColumns(names: OcrLine[], height: number): OcrLine[][] | undefined {
  const sorted = [...names].sort((a, b) => a.bounds.x - b.bounds.x), columns: OcrLine[][] = [];
  for (const l of sorted) {
    const last = columns[columns.length - 1];
    if (last && l.bounds.x - last[last.length - 1].bounds.x <= Math.max(0.05, height * 2.5)) last.push(l); else columns.push([l]);
  }
  const aligned = (c: OcrLine[]) => c.length >= 2 && c[c.length - 1].bounds.x - c[0].bounds.x <= height * 2.5;
  return columns.length >= 2 && columns.length <= 3 && columns.every(aligned) && columns.some(c => c.length >= 3) ? columns : undefined;
}
/** Names printed side by side have their amounts close by; a small shared drift is enough there. */
function nearbySlope(names: OcrLine[], amounts: OcrLine[]): number {
  const height = medianOf(names.map(l => l.bounds.height)), slopes: number[] = [];
  for (const n of names) {
    const next = amounts.filter(a => middle(a).x > middle(n).x && Math.abs(middle(a).y - middle(n).y) < height * 0.8)
      .sort((a, b) => a.bounds.x - b.bounds.x)[0];
    if (next) slopes.push((middle(next).y - middle(n).y) / (middle(next).x - middle(n).x));
  }
  return Math.max(-0.06, Math.min(0.06, medianOf(slopes)));
}
function rowsFromLines(input: OcrLine[], review: NutritionLabelResult['review'], unsure: Set<string>, printed: Map<string, string>): string[] {
  let lines = input.map(l => ({ ...l, text: withoutFootnote(l.text) })).filter(l => l.text.trim() && Object.values(l.bounds).every(Number.isFinite) && l.bounds.width > 0 && l.bounds.height > 0);
  const heading = lines.find(l => /영\s*양\s*정\s*보/.test(l.text) && hasTitle(l.text)) ?? lines.find(l => hasTitle(l.text));
  const below = (l: OcrLine) => !heading || middle(l).y >= heading.bounds.y - heading.bounds.height;
  const names = lines.filter(l => below(l) && containsNutrient(l.text));
  const paired: { lines: OcrLine[]; top: number; bottom: number }[] = [];
  if (names.length >= (heading ? 1 : 3)) {
    // The table spans its title, nutrient names and amounts. A narrow or centered title must not cut off the amounts.
    const margin = heading?.bounds.height ?? medianOf(names.map(l => l.bounds.height));
    const header = !heading ? lines.filter(l => middle(l).y < names[0].bounds.y + margin && middle(l).y > Math.min(...names.map(n => n.bounds.y)) - margin * 8 && l.bounds.x >= Math.min(...names.map(n => n.bounds.x)) - margin && /총\s*내\s*용\s*량|^[\d.,\s]*kcal/i.test(l.text)) : lines.filter(l => l.bounds.y >= heading.bounds.y - margin && l.bounds.y <= heading.bounds.y + margin * 2 && l.bounds.x + l.bounds.width >= heading.bounds.x - margin && /총\s*내\s*용\s*량|kcal|㎉|영\s*양\s*성\s*분|기\s*준\s*치|제\s*공\s*량/i.test(l.text));
    const left = Math.min(...[...(heading ? [heading] : []), ...names].map(l => l.bounds.x)) - margin;
    const top = Math.min(...names.map(l => l.bounds.y)) - margin, bottom = Math.max(...names.map(l => l.bounds.y + l.bounds.height)) + margin;
    const amounts = lines.filter(l => pureAmount.test(l.text.trim()) && l.bounds.x >= left && l.bounds.y >= top && l.bounds.y <= bottom);
    const right = Math.max(...[...(heading ? [heading] : []), ...header, ...names, ...amounts].map(l => l.bounds.x + l.bounds.width)) + margin;
    // A line mostly outside the table belongs to the next panel even when its end touches the border.
    lines = lines.filter(l => Math.min(right, l.bounds.x + l.bounds.width) - Math.max(left, l.bounds.x) >= l.bounds.width * 0.5);
    const whole = lines.filter(l => isCompleteEntry(l.text)).map(line => {
      const at = line.text.search(/[<>≤≥]?\s*[\dOo][\dOo.,]*\s*(?:kcal|kj|mg|μg|µg|㎍|㎎|㎉|g)/i), e = matchName(cleanName(line.text.slice(0, at))).entry;
      return { name: { line, code: e?.code, unit: e && canon(e.unit) }, text: line.text.slice(at) };
    }).filter(w => w.name.code);
    const beside = whole.every(w => whole.every(o => o === w || Math.abs(o.name.line.bounds.x - w.name.line.bounds.x) < w.name.line.bounds.height * 3)) ? percentsBeside(whole, lines) : new Map<OcrLine, OcrLine>();
    if (beside.size) {
      const taken = new Set(beside.values());
      lines = lines.filter(l => !taken.has(l)).map(l => beside.has(l) ? { ...l, text: `${l.text.trim()} ${beside.get(l)!.text.trim()}` } : l);
    }
    const plain = names.filter(l => !/\d/.test(l.text) || isNutrientName(l.text)), height = medianOf(names.map(l => l.bounds.height));
    const sideBySide = plain.filter(p => plain.some(q => q !== p && Math.abs(middle(q).y - middle(p).y) < height * 0.8 + Math.abs(middle(q).x - middle(p).x) * 0.12 && Math.abs(q.bounds.x - p.bounds.x) > height * 3));
    let slope = 0;
    const used = new Set<OcrLine>();
    /** One column of names with everything printed between it and the next column. */
    const pairColumn = (column: OcrLine[], until: number) => {
      // A name too damaged to recognise still takes its own row, so the rows around it do not move up.
      const from = Math.min(...column.map(l => l.bounds.x)) - height, to = Math.max(...column.map(l => l.bounds.x)) + height;
      const inside = lines.filter(l => middle(l).x >= from && middle(l).x < until);
      const damaged = inside.filter(l => !names.includes(l) && /[가-힣]{2}/.test(l.text) && !/\d/.test(l.text) && !hasTitle(l.text) && !/총|내용량|기준|비율/.test(l.text)
        && l.bounds.x >= from && l.bounds.x <= to && middle(l).y > top && middle(l).y < bottom);
      const table = pairTable([...column.map(line => { const e = matchName(cleanName(line.text)).entry; return { line, code: e?.code, unit: e && canon(e.unit) }; }), ...damaged.map(line => ({ line }))], inside);
      if (!table.reliable) {
        // Better empty than one row off: leave the amounts out and ask for another photo.
        review.tilted = true;
        for (const l of inside) if (column.includes(l) || (l.bounds.y >= top && readAmount(l))) used.add(l);
      } else for (const { name, amount, percent, unsure: uncertain } of table.rows.map((row, i) => row.name.code ? row : { ...row, name: restoreName(table.rows, i) })) {
        const parts = [name.line, amount, ...(percent ? [percent] : [])];
        parts.forEach(l => used.add(l));
        if (uncertain && name.code) unsure.add(name.code);
        paired.push({ lines: [{ ...name.line, text: parts.map(l => l.text.trim()).join(' ') }], top: name.line.bounds.y - table.slope * middle(name.line).x, bottom: name.line.bounds.y + name.line.bounds.height - table.slope * middle(name.line).x });
      }
      return table.slope;
    };
    // A printed name whose amount is lost must still show up as an empty row, not vanish.
    for (const l of plain) {
      const { entry: e, match } = matchName(cleanName(l.text));
      if (e && match === 'exact' && normalize(l.text).length > 1 && plain.filter(o => Math.abs(o.bounds.x - l.bounds.x) < height * 2.5).length > 2) printed.set(e.code, l.text.trim());
    }
    const columns = tableColumns(plain, height);
    if (columns) slope = medianOf(columns.map((column, i) => pairColumn(column, columns[i + 1] ? Math.min(...columns[i + 1].map(l => l.bounds.x)) - height * 0.5 : Infinity)));
    else if (sideBySide.length * 2 >= plain.length) slope = nearbySlope(plain, amounts);
    else slope = pairColumn(plain, Infinity);
    lines = lines.filter(l => !used.has(l));
    // Level what is left; an upright box around tilted text is also taller than the text itself.
    if (slope) lines = lines.map(l => { const b = l.bounds, height = Math.max(b.height * 0.5, b.height - Math.abs(slope) * b.width); return { ...l, bounds: { ...b, height, y: middle(l).y - slope * middle(l).x - height / 2 } }; });
  }
  const median = medianOf(lines.map(l => l.bounds.height));
  const rows: { lines: OcrLine[]; top: number; bottom: number }[] = [], entriesOnly: typeof rows = paired;
  for (const l of [...lines].sort((a, b) => middle(a).y - middle(b).y)) {
    if (isCompleteEntry(l.text)) { entriesOnly.push({ lines: [l], top: l.bounds.y, bottom: l.bounds.y + l.bounds.height }); continue; }
    const b = l.bounds, cy = b.y + b.height / 2;
    const row = rows.find(r => Math.max(0, Math.min(r.bottom, b.y + b.height) - Math.max(r.top, b.y)) / Math.min(r.bottom - r.top, b.height) >= 0.5 || Math.abs(cy - (r.top + r.bottom) / 2) <= 0.6 * median);
    if (row) { row.lines.push(l); row.top = Math.min(row.top, b.y); row.bottom = Math.max(row.bottom, b.y + b.height); }
    else rows.push({ lines: [l], top: b.y, bottom: b.y + b.height });
  }
  return [...rows, ...entriesOnly].sort((a, b) => a.top + a.bottom - b.top - b.bottom).map(r => r.lines.sort((a, b) => a.bounds.x - b.bounds.x).map(l => l.text.trim()).join(' '));
}
/** Printed separators touching a number, and the letter O read in place of zero next to a unit. */
function tidyRow(row: string): string {
  const unit = '(?:kcal|kj|mg|ml|μg|µg|g|%)';
  let out = row.replace(new RegExp(`(^|[\\s:(가-힣])([\\dOo][\\dOo.,]*)(?=\\s*${unit}(?![a-z]))`, 'gi'), (_, before: string, digits: string) => before + digits.replace(/[Oo]/g, '0'));
  out = out.replace(/([가-힣])\s*:\s*(?=[<>≤≥]?\s*\d)/g, '$1 ');
  // "17 mg1%": a percentage stuck to the unit. "0 9 0%": a zero whose g was read as 9, with its percentage after it.
  out = out.replace(/(\d\s*(?:kcal|mg|μg|µg|g))(?=\d[\d.]*\s*%)/gi, '$1 ').replace(/(^|[\s가-힣])0\s+9(?=\s+\d[\d.]*\s*%)/g, '$10 g');
  return out.replace(new RegExp(`([가-힣]+)\\s*\\(\\s*([<>≤≥]?\\s*\\d[\\d.,]*\\s*${unit})\\s*\\)`, 'gi'), (all: string, name: string, value: string) => matchName(name).entry ? `${name} ${value}` : all);
}
const end = '(?:당(?!류)|기준(?![가-힣]))', paren = `(?:\\(\\s*(?<num>${num})\\s*(?<unit>g|ml)\\s*\\))?`;
const basisPatterns: [NutritionBasis['type'], string][] = [
  ['total_package', `총\\s*내\\s*용\\s*량\\s*${end}`], ['total_package', `(?:한|1)\\s*포장\\s*${end}`],
  ['per_unit', `단위\\s*내\\s*용\\s*량\\s*${paren}\\s*${end}`],
  ['per_serving', `1\\s*회\\s*(?:제공량|섭취\\s*참고량)\\s*(?:${num}\\s*[가-힣]{1,3}\\s*)?${paren}\\s*${end}`],
  ['per_serving', `1\\s*회\\s*제공량\\s*(?:${num}\\s*[가-힣]{1,3}\\s*)?\\(\\s*(?<num>${num})\\s*(?<unit>g|ml)\\s*\\)`],
  ['per_daily_intake', `1\\s*일\\s*섭취량\\s*${end}`], ['per_quantity', `(?<num>${num})\\s*(?<unit>g|kg|ml|㎖|l)\\s*${end}`],
  ['per_unit', `(?<num>${num})\\s*(?<unit>g|ml)\\s*[/|(]?\\s*(?:(?<cnt>1|한)\\s*)?(?<cu>봉지|봉|개|팩|병|캔|포|정|캡슐|조각|스틱|컵)\\s*\\)?\\s*${end}`],
  ['per_unit', `(?<cnt>${num}|한|두|세|네)\\s*(?<cu>[가-힣]{1,3})\\s*${paren}\\s*${end}`],
  ['per_unit', `(?<![가-힣0-9])(?<cu>봉지|봉|개|팩|병|캔|포|정|캡슐|조각|스틱|컵)\\s*${paren}\\s*${end}`],
  ['per_quantity', `\\bper\\s+(?<num>${num})\\s*(?<unit>g|ml)\\b`], ['per_serving', '\\bper\\s+serving\\b'],
  ['per_unit', '\\bper\\s+(?:1\\s+|one\\s+)?(?<cu>pack(?:age)?|bag|bar|piece|bottle|can|stick|pouch|cup)\\b'],
];
function convert(value: string, from: string, to: string): string | undefined {
  const exponents: Record<string, number> = { g: 0, mg: -3, 'μg': -6 };
  if (from === to) return value;
  if (from in exponents && to in exponents) return String(Number((Number(value) * 10 ** (exponents[from] - exponents[to])).toPrecision(14)));
  if (from === 'kJ' && to === 'kcal') return String(Math.round(Number(value) / 4.184 * 10) / 10);
}
function statedTotals(texts: string[]): { quantity: string; unit: string; kcal: string }[] {
  const found: { quantity: string; unit: string; kcal: string }[] = [];
  for (const text of texts) {
    const m = /(\d[\d,]*(?:\.\d+)?)\s*(kg|g|ml|l)\s*\(\s*(?:총\s*)?(\d[\d,]*(?:\.\d+)?)\s*kcal/i.exec(text.normalize('NFKC'));
    if (m) found.push({ quantity: dec(m[1]), unit: canon(m[2]), kcal: dec(m[3]) });
  }
  return found;
}
export function parseNutrition(input: OcrLine[], inputText = ''): NutritionLabelResult {
  const lines = input.map(l => ({ ...l, text: repairMicro(repairTotal(l.text)) })).flatMap(splitColumns), text = repairMicro(repairTotal(inputText));
  const review: NutritionLabelResult['review'] = { unmatched: [], ambiguous: [], conflicts: [], leftoverText: [], notes: [] };
  const unsure = new Set<string>(), printed = new Map<string, string>();
  const rows = lines.length ? rowsFromLines(lines, review, unsure, printed) : text.split(/\r?\n/);
  let start = rows.findIndex(hasTitle);
  // A tilted title can sort below the first entries; never skip entries or the total content printed above it.
  if (start > 0) for (const row of [rows.findIndex(containsNutrient), rows.findIndex(r => /총\s*내\s*용\s*량\s*\d/.test(r))]) if (row >= 0 && row < start) start = row;
  if (start < 0) { start = 0; review.notes.push('영양정보 제목을 찾지 못해 사진 전체를 대상으로 읽음'); }
  let pack: Package | undefined, totalRow: number | undefined, pending = '', unitContent: { quantity: string; unit: string } | undefined;
  let looseTotal: { digits: string; separate: boolean } | undefined;
  const bases: Basis[] = [], items: Value[] = [], energies: { row: number; value: Value }[] = [];
  const amount = `(?<![A-Za-z0-9.:,(\\-])(?<pre>[<>≤≥])?\\s*(?<num>${num})\\s*(?<unit>kcal|kj|mg|ml|μg|µg|㎍|㎎|㎉|㎖|iu|g|l)(?![a-z])(?:\\s*(?<qual>RAE|RE|DFE|NE|α-?TE))?(?:\\s*(?<post>미만|이하|초과|이상))?`;
  for (let rowIndex = start; rowIndex < rows.length; rowIndex++) {
    let row = tidyRow(rows[rowIndex].normalize('NFKC'));
    if (/기준치.*(?:2,?000\s*kcal|기준이므로|다를\s*수)|개인의\s*필요\s*열량/i.test(row)) break;
    row = row.replace(rx(`총\\s*${num}\\s*회\\s*제공량\\s*\\(\\s*(${num})\\s*(g|ml)\\s*\\)`), '총 내용량 $1 $2');
    row = row.replace(rx(`총\\s*내\\s*용\\s*량\\s*(?<num>${num})\\s*(?<unit>g|kg|ml|l)(?<paren>\\s*\\([^)]*\\))?(?<dang>\\s*당)?`), (...args: any[]) => {
      const g = args[args.length - 1] as Record<string, string>; pack = { quantity: dec(g.num), unit: canon(g.unit) }; totalRow = rowIndex;
      if (g.paren) {
        const wc = rx(`(?<w>${num})\\s*(?<wu>g|ml)\\s*[×x*]\\s*(?<c>${num})\\s*(?<cu>[가-힣]{1,3})?`).exec(g.paren)?.groups ?? rx(`(?<c>${num})\\s*(?<cu>[가-힣]{1,3})\\s*[×x*]\\s*(?<w>${num})\\s*(?<wu>g|ml)`).exec(g.paren)?.groups;
        const count = wc ?? rx(`(?<c>${num})\\s*(?<cu>[가-힣]{1,3})`).exec(g.paren)?.groups;
        if (count && Number(dec(count.c)) > 0) { pack.unitCount = dec(count.c); pack.unitWord = count.cu; pack.unitQuantity = wc ? dec(wc.w) : String(Math.round(Number(pack.quantity) / Number(pack.unitCount) * 100) / 100); pack.unitQuantityUnit = wc ? canon(wc.wu) : pack.unit; }
      }
      if (g.dang) bases.push({ type: 'total_package', quantity: pack.quantity, unit: pack.unit, printedText: args[0], needsReview: false, needsUnitWeight: false });
      return ' ';
    });
    if (!pack) row = row.replace(rx(`총\\s*내\\s*용\\s*량\\s*(?<num>${num})(?<nine>\\s+9)?(?=\\s|$)`), (...args: any[]) => {
      // The unit is often lost or a "g" read as 9: "700 9", "7009". The amount is kept for confirmation.
      const g = args[args.length - 1] as Record<string, string>; looseTotal = { digits: dec(g.num), separate: !!g.nine }; totalRow = rowIndex;
      return ' ';
    });
    row = row.replace(rx(`단위\\s*내\\s*용\\s*량\\s*(?<num>${num})\\s*(?<unit>g|ml)(?!\\s*당)`), (...args: any[]) => { const g = args[args.length - 1]; unitContent = { quantity: dec(g.num), unit: canon(g.unit) }; return ' '; });
    for (const [type, pattern] of basisPatterns) row = row.replace(rx(pattern), (...args: any[]) => {
      const g = typeof args[args.length - 1] === 'object' ? args[args.length - 1] : {};
      if (g.cu === '회' || g.cu === '일' || (g.cu?.startsWith('회') && g.cu !== '회분')) return args[0];
      bases.push({ type: g.cu === '회분' ? 'per_serving' : type, quantity: g.num ? dec(g.num) : undefined, unit: g.unit ? canon(g.unit) : undefined, count: ({ 한: '1', 두: '2', 세: '3', 네: '4' } as Record<string, string>)[g.cnt] ?? (g.cnt ? dec(g.cnt) : type === 'per_unit' || type === 'per_serving' || type === 'per_daily_intake' ? '1' : undefined), countUnit: g.cu ?? (type === 'per_serving' ? '회분' : type === 'per_daily_intake' ? '일' : type === 'per_unit' ? '단위 내용량' : undefined),
        // "200mL / 캔 기준" is shown the way the app writes every other basis.
        printedText: type === 'per_unit' && pattern.startsWith('(?<num>') ? `1${g.cu}(${dec(g.num)}${canon(g.unit)})당` : args[0], needsReview: /포장/.test(args[0]), needsUnitWeight: false }); return ' ';
    });
    row = row.replace(/1\s*일\s*영양성분|기준치에\s*대한\s*비율\s*(?:\(\s*%\s*\))?/g, ' ').replace(title, ' ').replace(/\s+/g, ' ').trim();
    if (!row) continue;
    const tokens = [ ...Array.from(row.matchAll(rx(amount)), m => ({ m, kind: 'amount' })), ...Array.from(row.matchAll(rx(`(?<![A-Za-z0-9.:,(\\-])(?<num>${num})\\s*%`)), m => ({ m, kind: 'percent' })), ...Array.from(row.matchAll(rx('(?:(?<=\\s)|^)(?<word>미량|없음|[-–—])(?=\\s|$)', 'g')), m => ({ m, kind: 'nonnum' })) ];
    // A unit that cannot be made out ("84xx DFE") must not take the number with it.
    for (const m of row.matchAll(rx(`(?<![A-Za-z0-9.:,(\\-])(?<num>${num})\\s*[a-zμ]{1,3}(?![a-z])(?:\\s*(?<qual>RAE|RE|DFE|NE|α-?TE))?`))) if (!tokens.some(t => t.m.index! < m.index! + m[0].length && m.index! < t.m.index! + t.m[0].length)) tokens.push({ m, kind: 'bare' });
    for (const m of row.matchAll(rx(`(?:(?<=\\s)|^)(?<num>${num})(?=\\s|$)`))) if (!tokens.some(t => t.m.index! <= m.index! && m.index! < t.m.index! + t.m[0].length)) tokens.push({ m, kind: 'bare' });
    tokens.sort((a, b) => a.m.index! - b.m.index!);
    if (!tokens.length && matchName(row).match !== 'unmatched') { if (pending) review.leftoverText.push(pending); pending = row; continue; }
    let cursor = 0, previous: Value | undefined;
    for (const { m, kind } of tokens) {
      if (m.index! < cursor) continue;
      let name = row.slice(cursor, m.index).replace(/^[\s:|·ㆍ-]+|[\s:|·ㆍ-]+$/g, ''); cursor = m.index! + m[0].length;
      if (kind === 'percent') { if (previous && !/[가-힣]/.test(name)) previous.referencePercent = dec(m.groups!.num); else if (name) review.leftoverText.push(name); continue; }
      name = cleanName(name);
      if (pending) { if (!name) name = pending; else review.leftoverText.push(pending); pending = ''; }
      const g = m.groups!;
      // kcal and kJ measure only energy, so stray text in front of them is never a nutrient name.
      if (/^(?:kcal|㎉|kj)$/i.test(g.unit ?? '') && matchName(name).entry?.code !== 'A001') { if (name) review.leftoverText.push(name); name = ''; }
      const hit = matchName(name), e = hit.entry;
      // "국번없이 1399" or an address: a number without a unit beside an unknown word is not a nutrient.
      if (name && kind === 'bare' && hit.match === 'unmatched') { review.leftoverText.push(`${name} ${m[0].trim()}`); continue; }
      const op = ({ '<': 'lt', '≤': 'lte', '>': 'gt', '≥': 'gte', 미만: 'lt', 이하: 'lte', 초과: 'gt', 이상: 'gte' } as Record<string, Value['operator']>)[g.pre ?? g.post];
      const value: Value = { ...(e ? blank(e) : { name, needsReview: true, reviewReasons: [], notices: [], alternatives: [] }), printedName: name, value: g.num ? dec(g.num) : undefined, unit: e ? canon(e.unit) : g.unit ? canon(g.unit) : undefined, printedUnit: g.unit ? canon(g.unit) : undefined, printedUnitQualifier: g.qual, printedValue: m[0].trim(), operator: op, state: kind === 'bare' && !(e && Number(dec(g.num)) === 0) ? 'ambiguous' : kind === 'nonnum' ? g.word === '미량' ? 'trace' : g.word === '없음' ? 'none_declared' : 'dash' : op ? 'bounded' : Number(dec(g.num)) === 0 ? 'explicit_zero' : 'exact', match: hit.match, candidates: hit.candidates, // A close misspelling has one possible nutrient (matchName rejects near ties), and zero is zero in any unit.
        needsReview: !e || (kind === 'bare' && Number(dec(g.num)) !== 0), reviewReasons: [] };
      if (!name) { if (value.printedUnit === 'kcal' || value.printedUnit === 'kJ') { value.code = 'A001'; value.name = '열량'; value.unit = 'kcal'; value.match = 'nameless_energy_unit'; value.needsReview = false; energies.push({ row: rowIndex, value }); } else review.leftoverText.push(m[0]); }
      else { if (!e) value.reviewReasons.push(hit.match === 'ambiguous' ? '후보 중 성분 선택 필요' : '사전에 없는 성분: 목록에서 선택 필요'); if (kind === 'bare') {
        const trimmed = value.value && value.unit === 'g' ? /^(\d+(?:\.\d+)?)9$/.exec(value.value)?.[1] : undefined;
        if (trimmed) { value.alternatives = [{ value: trimmed, unit: 'g', label: '' }, { value: value.value!, unit: 'g', label: '' }]; }
      } items.push(value); }
      previous = value;
    }
    const tail = row.slice(cursor).trim(); if (tail) review.leftoverText.push(tail);
  }
  if (pending) review.leftoverText.push(pending);
  if (!items.some(i => i.code === 'A001') && energies.length) { items.unshift(energies[0].value); const kcal = [...new Set(energies.map(({ value: v }) => convert(v.value ?? '', v.printedUnit ?? 'kcal', 'kcal')).filter((v): v is string => !!v))];
    // The same energy printed in both kcal and kJ differs only by rounding.
    if (kcal.some(v => Math.abs(Number(v) - Number(kcal[0])) > Math.max(1, Number(kcal[0]) * 0.01))) { energies[0].value.needsReview = true; energies[0].value.reviewReasons.push(`kcal 값이 여러 개(${kcal.join(', ')})`); } }
  // Elsewhere on the package: "내용량 700 g (1,235 kcal)". The same energy as the table means the table covers all of it.
  const stated = statedTotals(input.length ? input.map(l => l.text) : inputText.split(/\r?\n/));
  const energy = items.find(i => i.code === 'A001'), same = stated.find(t => energy?.value !== undefined && Number(t.kcal) === Number(convert(energy.value, energy.printedUnit ?? 'kcal', 'kcal')));
  let guessedTotal = false;
  if (!pack && same) pack = { quantity: same.quantity, unit: same.unit };
  else if (!pack && looseTotal) {
    const { digits, separate } = looseTotal, shorter = !separate && /^\d{2,}9$/.test(digits) ? digits.slice(0, -1) : undefined;
    const solids = ['A003', 'A005', 'A009'].reduce((sum, code) => sum + (Number(items.find(i => i.code === code)?.value) || 0), 0);
    pack = { quantity: shorter && Number(shorter) >= solids ? shorter : digits, unit: 'g' }; guessedTotal = true;
  }
  if (pack && unitContent) { pack.unitQuantity = unitContent.quantity; pack.unitQuantityUnit = unitContent.unit; }
  const unique = bases.filter((b, i) => bases.findIndex(a => JSON.stringify([a.type, a.quantity, a.unit, a.count, a.countUnit]) === JSON.stringify([b.type, b.quantity, b.unit, b.count, b.countUnit])) === i);
  let basis: Basis = { type: 'unknown', needsReview: true, needsUnitWeight: false };
  if (unique.length === 1) basis = { ...unique[0], resolution: 'explicit' };
  else if (unique.length > 1) review.notes.push('기준량이 여러 개: ' + unique.map(b => b.printedText).join(', ') + ' (여러 기준 열 분리는 아직 미구현)');
  else if (pack && energies[0] && totalRow !== undefined && Math.abs(energies[0].row - totalRow) <= 1) { basis = { type: 'total_package', quantity: pack.quantity, unit: pack.unit, needsReview: true, needsUnitWeight: false, resolution: 'inferred_total_package' }; review.notes.push('기준량 문구가 없어 머리글의 총 내용량·열량으로 총 내용량 기준을 추정함'); }
  if (same && pack && !unique.length) basis = { type: 'total_package', quantity: pack.quantity, unit: pack.unit, needsReview: false, needsUnitWeight: false, resolution: 'stated_energy' };
  if (guessedTotal) basis.needsReview = true;
  if (basis.type === 'total_package' && !basis.quantity && pack) { basis.quantity = pack.quantity; basis.unit = pack.unit; }
  if (basis.type === 'per_unit' && !basis.quantity) {
    const q = pack?.unitQuantity ?? unitContent?.quantity, word = pack?.unitWord, cu = basis.countUnit ?? '';
    if (q && (!word || cu === '단위 내용량' || word.startsWith(cu) || cu.startsWith(word))) { basis.quantity = String(Number(q) * Number(basis.count ?? '1')); basis.unit = pack?.unitQuantityUnit ?? unitContent?.unit; basis.quantityFromPackage = true; } else basis.needsUnitWeight = true;
  }
  if (basis.type === 'per_serving' && !basis.quantity) basis.needsUnitWeight = true;
  if ([basis.quantity, basis.count].some(q => q !== undefined && Number(q) <= 0)) { basis.needsReview = true; review.notes.push('기준량이 0으로 읽힘: 사진 확인'); }
  // The small number in 비타민 B₁ is often misread ("비타민B,"). Its unit and percentage usually leave one vitamin only.
  for (const item of items) if (!item.code && /^비타민\s*[b8]\S{0,2}$/i.test(item.name.normalize('NFKC'))) {
    const fits = ['B005', 'B006', 'B007', 'B008'].filter(code => !items.some(i => i.code === code) && item.printedUnit === canon(entries.get(code)!.unit) && Number(item.referencePercent) > 0 && agreesWithPercent(code, Number(item.value), Number(item.referencePercent)));
    if (fits.length === 1) { const e = entries.get(fits[0])!; Object.assign(item, { code: e.code, name: e.name_ko, unit: canon(e.unit), match: 'percent', candidates: [], needsReview: true, reviewReasons: [`'${item.printedName}'로 읽혀 %로 판단함`] }); }
  }
  // Narrow or bold print often loses one letter of a name ("지빙", "칼숨", "L트륨"). The unit, the percentage and what is
  // left of the letters must all point to one nutrient that is not already on the label; the user is asked to confirm it.
  for (const item of items) {
    const printed = normalize(item.printedName ?? item.name ?? '');
    if (item.code || !/[가-힣]/.test(printed) || item.value === undefined || !item.printedUnit) continue;
    const letters = jamo(printed), percent = Number(item.referencePercent ?? NaN);
    const fits = rules.nutrients.filter(e => !items.some(i => i.code === e.code) && item.printedUnit === canon(e.unit) && agreesWithPercent(e.code, Number(item.value), percent) !== false).map(e => {
      const name = jamo(normalize(e.name_ko));
      return { e, alike: 1 - distance(letters, name) / Math.max(letters.length, name.length), agrees: percent > 0 && agreesWithPercent(e.code, Number(item.value), percent) === true };
    // Without a confirming percentage only the nine names printed on every label are guessed.
    }).filter(f => f.agrees ? f.alike >= 0.4 : core.includes(f.e.code) && f.alike >= 0.55).sort((a, b) => b.alike - a.alike);
    if (!fits.length || (fits[1] && fits[0].alike - fits[1].alike < 0.2)) continue;
    const e = fits[0].e;
    Object.assign(item, { code: e.code, name: e.name_ko, unit: canon(e.unit), unitQualifier: e.unit_qualifier ?? undefined, match: 'restored', candidates: [], needsReview: true, reviewReasons: [`'${item.printedName}'(으)로 읽혀 ${e.name_ko}(으)로 추정함`] });
  }
  const byCode = new Map<string, Value[]>();
  for (const item of items) { if (!item.code) { (item.match === 'ambiguous' ? review.ambiguous : review.unmatched).push(item); continue; } byCode.set(item.code, [...(byCode.get(item.code) ?? []), item]); }
  const selected = new Map<string, Value>();
  for (const [code, list] of byCode) {
    const chosen = list[0];
    if (new Set(list.map(v => [v.value && convert(v.value, v.printedUnit ?? v.unit ?? '', v.unit ?? ''), v.unit, v.state, v.operator].join('|'))).size > 1) { chosen.state = 'conflict'; chosen.needsReview = true; chosen.reviewReasons.push('같은 성분에 서로 다른 값'); review.conflicts.push(list); }
    selected.set(code, chosen);
  }
  const required = core.map(c => selected.get(c) ?? blank(entries.get(c)!)), additional = [...selected.values(), ...[...printed].filter(([code]) => !selected.has(code)).map(([code, name]) => ({ ...blank(entries.get(code)!), printedName: name }))].filter(v => !core.includes(v.code!));
  checkValues([...required, ...additional], basis);
  for (const v of [...required, ...additional]) if (v.code && unsure.has(v.code) && v.value !== undefined) { v.needsReview = true; v.reviewReasons.push('옆줄 값일 수 있음'); }
  return { package: pack, basis, required, additional, review };
}
function checkValues(values: Value[], basis: Basis) {
  const p = rules.plausibility, density = p.max_density_g_per_ml ?? 1.5;
  const volume = basis.unit === 'mL' || basis.unit === 'L';
  const amount = basis.quantity && ['g', 'kg', 'mL', 'L'].includes(basis.unit ?? '') ? Number(basis.quantity) * (basis.unit === 'kg' || basis.unit === 'L' ? 1000 : 1) : 0;
  const ceiling = amount * (volume ? density : 1), unitChecked = new Set<Value>();
  const flag = (v: Value, reason: string) => { v.needsReview = true; if (!v.reviewReasons.includes(reason)) v.reviewReasons.push(reason); };
  function impossible(v: Value, n: number) {
    if (!(ceiling > 0)) return '';
    const factors: Record<string, number> = { g: 1, mg: 0.001, 'μg': 0.000001 };
    const limits = p.physical_limits_per_100 as Record<string, number>;
    if ((v.unit && factors[v.unit] && n * factors[v.unit] > ceiling) || (limits[v.code!] && n * 100 / ceiling > limits[v.code!])) return `${volume ? `밀도 상한 ${density} g/mL로 가정해도 ` : ''}값이 기준량(${basis.quantity} ${basis.unit})보다 큼`;
    return '';
  }
  for (const v of values) {
    if (v.value === undefined || !v.unit || !v.printedUnit) continue;
    const percent = Number(v.referencePercent ?? NaN), sameQualifier = normalize(v.printedUnitQualifier ?? '') === normalize(v.unitQualifier ?? '');
    if (v.printedUnit === v.unit && sameQualifier) v.printedUnitQualifier = v.unitQualifier;
    else if (!sameQualifier && !v.printedUnitQualifier && agreesWithPercent(v.code, Number(v.value), percent) && percent > 0) v.printedUnitQualifier = v.unitQualifier;
    // "6 mg" of biotin at 20 % is a misread 6 μg: the percentage fits the nutrient's own unit, not the printed one.
    if (v.printedUnit !== v.unit && v.unit !== 'kcal' && percent > 0 && agreesWithPercent(v.code, Number(v.value), percent)) { v.printedUnit = v.unit; v.printedUnitQualifier = v.unitQualifier; }
    if (v.printedUnit !== v.unit || v.printedUnitQualifier !== v.unitQualifier) {
      const converted = sameQualifier ? convert(v.value, v.printedUnit, v.unit) : undefined;
      const label = `라벨 ${v.value} ${v.printedUnit} → ${converted ?? ''} ${v.unit}`;
      if (converted === undefined) { v.value = undefined; v.state = 'ambiguous'; flag(v, label + ' 환산 불가: 사진 보고 직접 입력'); }
      else if (impossible(v, Number(converted))) { flag(v, label + ': ' + impossible(v, Number(converted))); v.alternatives = [{ value: v.value, unit: v.unit, label: '단위를 잘못 읽은 경우' }, { value: converted, unit: v.unit, label: `라벨 단위(${v.printedUnit})가 맞는 경우` }]; unitChecked.add(v); }
      else {
        const settled = v.unit === 'kcal' || Number(v.value) === 0 || agreesWithPercent(v.code, Number(converted), percent);
        v.value = converted;
        // A label rarely prints sodium in g or fat in mg; more often the amount belongs to another row.
        if (settled) v.notices.push(label); else flag(v, label);
      }
    }
    if (!unitChecked.has(v) && ['exact', 'explicit_zero', 'bounded'].includes(v.state) && v.operator !== 'lt' && v.operator !== 'lte') { const why = impossible(v, Number(v.value)); if (why) flag(v, why + ': 사진 확인'); }
  }
  for (const v of values) {
    const percent = v.referencePercent === undefined ? NaN : Number(v.referencePercent);
    if (v.value === undefined || v.operator) continue;
    if (!Number.isFinite(percent)) {
      // Without a percentage a lost decimal point shows only as a leading zero ("077") or an unusually large amount.
      if (/^0\d+$/.test(v.value) && Number(v.value) > 0) { flag(v, `읽은 값 ${v.value}을 0.${v.value.slice(1)}로 넣음`); v.value = `0.${v.value.slice(1)}`; }
      else if (/^\d{2,}$/.test(v.value) && exceedsTwoDays(v.code, Number(v.value))) flag(v, '소수점이 빠졌는지 확인');
      continue;
    }
    const trimmed = v.alternatives.find(a => a.label === '' && a.value !== v.value && agreesWithPercent(v.code, Number(a.value), percent));
    const agrees = agreesWithPercent(v.code, Number(v.value), percent);
    // Both readings fit the percentage: leave the choice to the user.
    if (agrees === undefined || (agrees && trimmed)) continue;
    if (agrees || trimmed) {
      // The printed percentage settles a missing unit or a "g" read as 9.
      if (trimmed) v.value = trimmed.value;
      if (v.state === 'ambiguous') { v.state = Number(v.value) === 0 ? 'explicit_zero' : 'exact'; v.alternatives = []; v.needsReview = false; }
    } else {
      // A lost decimal point: iron "18 mg" at 15 % can only be 1.8 mg.
      const shifted = percent > 0 && /^\d{2,}$/.test(v.value) ? [1, 2].map(n => v.value!.slice(0, -n) + '.' + v.value!.slice(-n)).filter(s => /^\d/.test(s)).map(s => String(Number(s))).filter(s => agreesWithPercent(v.code, Number(s), percent)) : [];
      if (shifted.length === 1) { flag(v, `읽은 값 ${v.value}은 ${v.referencePercent}%와 맞지 않아 ${shifted[0]}로 넣음`); v.value = shifted[0]; if (v.state === 'ambiguous') v.state = 'exact'; }
      else flag(v, `${v.referencePercent} %와 맞지 않음`);
    }
  }
  // Trans fat has no percentage to check against and is almost always 0, so any other amount is worth a look.
  for (const v of values) if (v.code === 'A006' && Number(v.value) > 0) flag(v, '0이 아닌 값');
  const get = (code: string) => values.find(v => v.code === code);
  const exact = (v?: Value) => v?.value !== undefined && ['exact', 'explicit_zero'].includes(v.state) ? Number(v.value) : undefined;
  const low = (v?: Value) => v?.operator === 'lt' || v?.operator === 'lte' ? 0 : v?.value !== undefined && (['exact', 'explicit_zero'].includes(v.state) || v.operator === 'gt' || v.operator === 'gte') ? Number(v.value) : undefined;
  const flagCodes = (codes: string[], reason: string) => codes.forEach(c => { const v = get(c); if (v) flag(v, reason); });
  const cpf = ['A003', 'A009', 'A005'].map(c => low(get(c)));
  if (ceiling > 0 && cpf.every(v => v !== undefined) && (cpf as number[]).reduce((a, b) => a + b, 0) > ceiling) flagCodes(['A003', 'A009', 'A005'], '탄수화물·단백질·지방 합이 기준량보다 큼');
  function over(parts: string[], total: string, reason: string) {
    const t = exact(get(total)), nums = parts.map(c => low(get(c)));
    if (t !== undefined && nums.every(n => n !== undefined) && (nums as number[]).reduce((a, b) => a + b, 0) > t) flagCodes([...parts, total], reason);
  }
  over(['A004'], 'A003', '당류가 탄수화물보다 큼'); over(['A007', 'A006'], 'A005', '포화지방·트랜스지방 합이 지방보다 큼'); over(['D005'], 'A003', '식이섬유가 탄수화물보다 큼');
  const e = exact(get('A001')), c = exact(get('A003')), pr = exact(get('A009')), f = exact(get('A005'));
  if (e !== undefined && c !== undefined && pr !== undefined && f !== undefined) {
    const kc = p.energy_kcal_per_g.A003;
    let calc = c * kc + pr * p.energy_kcal_per_g.A009 + f * p.energy_kcal_per_g.A005;
    for (const [code, kcal] of Object.entries(p.carbohydrate_components_kcal_per_g)) { const v = exact(get(code)); if (v !== undefined) calc -= v * (kc - kcal); }
    if (Math.abs(e - calc) > Math.max(p.energy_tolerance_kcal, Math.max(e, calc) * p.energy_tolerance_ratio)) flagCodes(['A001', 'A003', 'A009', 'A005'], `표시 열량 ${e} kcal와 계산 열량 ${Math.round(calc)} kcal 차이가 큼`);
  }
  if (amount > 0) for (const v of values) {
    const max = entries.get(v.code!)?.typical_max_per_100, n = low(v);
    if (!unitChecked.has(v) && !v.needsReview && max !== null && max !== undefined && n !== undefined && n * 100 / amount > max) flag(v, '보통 식품보다 매우 높음');
  }
}
