import type { MealPlan } from './mealSuggestion';

// The meal plan as a printed A4 handout for the person. Assumes black-and-white printing and older readers:
// large letters, light grey drawings that never sit behind text, and meal times told apart by words, not colour.
// Only the person's name, the plan date and the meals are printed; staff notes and what was sent to the AI are not.
// Drawings are always inside the same unbreakable block as text, so a page never holds a drawing alone.
const escape = (text: string) => text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
/** At most this many cautions fit on the first page under a table of this many days. */
export const firstPageCautions = (days: number) => days <= 5 ? 3 : 0;
/** Leftovers on page 1 are kept to about two lines; the rest is counted. */
export function coverLeftovers(items: string[]): string {
  const shown: string[] = [];
  for (const item of items) { if ([...shown, item].join(', ').length > 34) break; shown.push(item); }
  if (!shown.length && items.length) shown.push(items[0].slice(0, 30));
  return shown.join(', ') + (items.length > shown.length ? ` 외 ${items.length - shown.length}개` : '');
}

// Original line drawing: layered mountains, firs and a river, in light greys.
const landscape = `<svg class="scene" viewBox="0 0 300 104" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
<rect width="300" height="104" fill="#f4f4f4"/>
<path d="M14 16 q8 -8 18 -3 q6 -7 15 -2 q9 -2 10 5 H14 Z M226 12 q7 -7 16 -3 q6 -6 14 -1 q8 -1 9 4 H226 Z" fill="#fff"/>
<path d="M0 74 L40 46 L72 62 L112 34 L150 58 L190 38 L230 58 L270 42 L300 56 V104 H0 Z" fill="#d4d4d4"/>
<path d="M112 34 L123 43 L114 43 L107 39 Z M190 38 L199 46 L191 46 Z M270 42 L278 49 L271 49 Z" fill="#fafafa"/>
<path d="M0 86 Q60 72 120 80 T240 76 T300 78 V104 H0 Z" fill="#bdbdbd"/>
<path d="M118 104 Q150 92 140 87 Q130 83 172 79" stroke="#fff" stroke-width="6" fill="none"/>
<g fill="#8a8a8a"><path d="M8 92 l7 -20 l7 20 Z"/><path d="M20 96 l6 -15 l6 15 Z"/><path d="M32 94 l4 -10 l4 10 Z"/><path d="M262 90 l7 -22 l7 22 Z"/><path d="M276 94 l6 -15 l6 15 Z"/></g>
</svg>`;
const meadow = `<svg class="meadow" viewBox="0 0 300 26" preserveAspectRatio="none" aria-hidden="true"><path d="M0 14 Q75 3 150 11 T300 8 V26 H0 Z" fill="#e2e2e2"/><path d="M0 21 Q80 13 160 19 T300 18 V26 H0 Z" fill="#cfcfcf"/></svg>`;
const ridge = `<svg class="ridge" viewBox="0 0 300 22" preserveAspectRatio="none" aria-hidden="true"><rect width="300" height="22" fill="#f4f4f4"/><path d="M0 20 L50 8 L90 17 L140 4 L190 15 L240 6 L300 16 V22 H0 Z" fill="#d4d4d4"/></svg>`;

// Runs in the page before it is printed. If the letters come out bigger than planned (another phone, another
// font), page 1 must still end above the meadow: first the cautions move to the top of page 2, then the
// table letters shrink step by step, never below 15pt.
const fitCover = `(function () {
  var cover = document.querySelector('.cover'), body = cover && cover.querySelector('.body'), meadow = cover && cover.querySelector('.meadow');
  if (!body || !meadow) return;
  function over() { return body.getBoundingClientRect().bottom > meadow.getBoundingClientRect().top - 8; }
  var cautions = body.querySelector('.cautions'), details = document.querySelector('.details');
  if (over() && cautions && details) {
    var box = document.createElement('div'); box.className = 'keep';
    var ridge = details.querySelector('.ridge'); if (ridge) box.appendChild(ridge);
    cautions.style.marginBottom = '6mm'; box.appendChild(cautions); details.insertBefore(box, details.firstChild);
  }
  var cells = body.querySelectorAll('.grid th, .grid td'), size = 20;
  while (over() && size > 15) { size -= 1; for (var i = 0; i < cells.length; i++) cells[i].style.fontSize = size + 'pt'; }
})();`;

export function mealPlanHtml(plan: MealPlan, person: string, planDate: string): string {
  const times = ['아침', '점심', '저녁'];
  const cell = (day: MealPlan['days'][number], time: string) => escape(day.meals.find(meal => meal.time === time)?.short ?? '');
  const table = `<table class="grid"><tr><th class="corner"></th>${times.map(t => `<th>${t}</th>`).join('')}</tr>${plan.days.map((day, i) =>
    `<tr><th>${i + 1}일</th>${times.map(t => `<td>${cell(day, t)}</td>`).join('')}</tr>`).join('')}</table>`;
  // Bold action on its own line, the reason under it: the line always breaks in the same place.
  const caution = (c: MealPlan['cautions'][number]) => `<div class="caution"><b>${escape(c.title)}</b>${c.reason ? `<span>${escape(c.reason)}</span>` : ''}</div>`;
  const first = plan.cautions.slice(0, firstPageCautions(plan.days.length)), rest = plan.cautions.slice(first.length);
  const details = plan.days.map(day => `<section class="day"><h2>${escape(day.day)}</h2>${day.meals.map(meal => `<div class="meal">
    <div class="menu"><span class="time">${escape(meal.time)}</span>${escape(meal.menu)}</div>
    ${meal.uses.length ? `<div class="line">받은 식품: ${escape(meal.uses.join(', '))}</div>` : ''}
    ${meal.extra.length ? `<div class="line">더 필요: ${escape(meal.extra.join(', '))}</div>` : ''}
    ${meal.steps.length ? `<div class="line">만드는 법: ${meal.steps.map((step, i) => `<span class="step">${'①②③'[i]} ${escape(step)}</span>`).join(' ')}</div>` : ''}
    ${meal.tip ? `<div class="line">· ${escape(meal.tip)}</div>` : ''}
  </div>`).join('')}</section>`).join('');
  return `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>이렇게 먹으면 좋아요</title><style>
  @page { size: A4; margin: 12mm; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif; color: #111; margin: 0; font-size: 18pt; line-height: 1.4; word-break: keep-all; overflow-wrap: break-word; }
  /* Page 1 is exactly one page: the meadow sits on its bottom edge. Its content is capped (see coverLeftovers, firstPageCautions). */
  .cover { position: relative; height: 270mm; page-break-after: always; }
  .keep { page-break-inside: avoid; break-inside: avoid; }
  .head { position: relative; } .scene { display: block; width: 100%; height: 62mm; }
  .title { position: absolute; left: 0; right: 0; top: 7mm; text-align: center; }
  .plaque { display: inline-block; background: #fff; border: 2.5pt solid #111; border-radius: 6mm; padding: 2mm 9mm; font-size: 34pt; font-weight: 700; letter-spacing: 1pt; line-height: 1.25; }
  .who { display: inline-block; background: #fff; border-radius: 3mm; padding: 0.5mm 4mm; margin-top: 2.5mm; font-size: 17pt; }
  .body { padding: 4mm 3mm 0; display: flex; flex-direction: column; gap: 3.5mm; }
  .count { text-align: center; background: #efefef; border-radius: 2mm; padding: 1.5mm 3mm; font-size: 17pt; }
  .grid { width: 100%; border-collapse: collapse; table-layout: fixed; }
  .grid th, .grid td { border: 1.2pt solid #444; padding: 2.2mm 1mm; text-align: center; font-size: 20pt; font-weight: 400; line-height: 1.25; }
  .grid th { background: #ececec; font-weight: 700; } .grid .corner { width: 15%; }
  .cautions { border: 2pt solid #111; border-radius: 3mm; padding: 2mm 4mm; } .cautions h3 { margin: 0 0 1mm; font-size: 19pt; }
  .caution { font-size: 19pt; line-height: 1.4; margin-bottom: 1.5mm; } .caution b { display: block; font-weight: 700; } .caution span { display: block; padding-left: 4mm; }
  .meadow { position: absolute; left: 0; right: 0; bottom: 0; display: block; width: 100%; height: 11mm; }
  .details { } .ridge { display: block; width: 100%; height: 9mm; margin-bottom: 4mm; }
  .day { page-break-inside: avoid; margin-bottom: 6mm; }
  h2 { font-size: 24pt; margin: 0 0 2mm; border-bottom: 2.5pt solid #111; }
  .meal { border: 1.2pt solid #444; border-radius: 2.5mm; padding: 2mm 4mm; margin-bottom: 2.5mm; page-break-inside: avoid; }
  .menu { font-size: 22pt; font-weight: 700; } .time { display: inline-block; border: 1.5pt solid #111; border-radius: 4mm; padding: 0 3mm; margin-right: 3mm; font-size: 17pt; }
  .line { font-size: 19pt; } .step { white-space: nowrap; }
  .more { margin-top: 2mm; } .note { font-size: 13pt; color: #333; margin-top: 4mm; }
  </style></head><body>
  <section class="cover">
    <div class="head">${landscape}<div class="title"><div class="plaque">이렇게 먹으면 좋아요</div><br><div class="who">${escape(person)} 님 · ${escape(planDate)} 배분</div></div></div>
    <div class="body">
      <div class="count">받은 식품으로 <b>${plan.days.length}일</b> 식단${plan.leftovers.length ? ` · 남는 것: ${escape(coverLeftovers(plan.leftovers))}` : ''}</div>
      ${table}
      ${first.length ? `<div class="cautions"><h3>주의할 점</h3>${first.map(caution).join('')}</div>` : ''}
    </div>
    ${meadow}
  </section>
  <section class="details">
    ${!first.length && rest.length ? `<div class="keep">${ridge}<div class="cautions" style="margin-bottom:6mm"><h3>주의할 점</h3>${rest.map(caution).join('')}</div></div>${details}` : details.replace('<section class="day">', `<section class="day">${ridge}`)}
    ${first.length && rest.length ? `<div class="cautions more"><h3>더 주의할 점</h3>${rest.map(caution).join('')}</div>` : ''}
    <div class="note">AI가 제안한 식단입니다. 몸에 맞지 않거나 치료 중인 병이 있으면 의사와 상의하세요.</div>
  </section>
  <script>${fitCover}</script>
  </body></html>`;
}
