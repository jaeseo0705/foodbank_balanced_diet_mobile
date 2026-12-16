import type { MealPlan } from './mealSuggestion';

// The meal plan as a printable A4 page for the person. Large letters, because many readers are older.
// Only the person's name, the plan date and the meals are printed; nothing that was sent to the AI.
const escape = (text: string) => text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export function mealPlanHtml(plan: MealPlan, person: string, planDate: string): string {
  const days = plan.days.map(day => `<section class="day"><h2>${escape(day.day)}</h2>${day.meals.map(meal => `<div class="meal">
    <div class="menu"><span class="time">${escape(meal.time)}</span> ${escape(meal.menu)}</div>
    ${meal.uses.length ? `<div class="line">받은 식품: ${escape(meal.uses.join(', '))}</div>` : ''}
    ${meal.extra.length ? `<div class="line sub">더 필요한 재료: ${escape(meal.extra.join(', '))}</div>` : ''}
    ${meal.tip ? `<div class="line sub">${escape(meal.tip)}</div>` : ''}
  </div>`).join('')}</section>`).join('');
  const cautions = plan.cautions.length ? `<section class="day"><h2>주의할 점</h2>${plan.cautions.map(text => `<div class="line">· ${escape(text)}</div>`).join('')}</section>` : '';
  return `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>이렇게 먹으면 좋아요</title><style>
  @page { size: A4; margin: 16mm; }
  body { font-family: -apple-system, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif; color: #111; font-size: 18pt; line-height: 1.55; margin: 0; }
  h1 { font-size: 28pt; margin: 0 0 4pt; } .who { font-size: 17pt; color: #333; margin-bottom: 10pt; }
  .summary { font-size: 18pt; margin: 0 0 12pt; }
  .day { border: 1.5pt solid #222; border-radius: 8pt; padding: 8pt 12pt; margin-bottom: 10pt; page-break-inside: avoid; }
  h2 { font-size: 22pt; margin: 0 0 4pt; } .meal { border-top: 1pt solid #bbb; padding: 6pt 0; }
  .menu { font-size: 20pt; font-weight: 700; } .time { display: inline-block; min-width: 2.6em; }
  .line { font-size: 17pt; } .sub { color: #333; } .note { font-size: 13pt; color: #444; margin-top: 8pt; }
  </style></head><body>
  <h1>이렇게 먹으면 좋아요</h1><div class="who">${escape(person)} 님 · ${escape(planDate)} 배분</div>
  <p class="summary">${escape(plan.summary)}</p>${days}${cautions}
  <div class="note">AI가 만든 식단 제안을 담당자가 확인해 드리는 것입니다. 몸 상태에 맞지 않으면 담당자나 의료진과 상의해 주세요.</div>
  </body></html>`;
}
