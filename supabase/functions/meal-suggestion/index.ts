// Supabase Edge Function "meal-suggestion": suggests meals for one person who asked for them,
// from what that person received, using the Claude API.
//
// What reaches Claude: age (from the birth year), gender, 특이사항, 비고, the latest 상담내용 and the
// received products with their nutrition. No name, ID, resident number, phone or address. The database
// function fms_meal_profile (supabase/meal-suggestion.sql) hands over only these fields; the notes are
// cleaned once more here, and the app shows staff exactly this before anything is sent.
//
// The Claude API key is a Supabase secret named ANTHROPIC_API_KEY. It never reaches the app.
// This file is self-contained so that it can be pasted into the Supabase dashboard editor.

export const MODEL = 'claude-opus-5-5';
// Opus 5.5 always thinks first; medium (its default) is needed to put together meals people actually eat.
export const EFFORT = 'medium';
export const MAX_DAYS = 7;
const limit = (text: unknown, max: number) => String(text ?? '').trim().slice(0, max);

/** Patterns that must never leave the server, even when a staff member typed them into a note. */
export function redact(text: string): string {
  return text.normalize('NFKC')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[삭제됨]')
    .replace(/\d{6}\s*-?\s*[1-8]\d{6}/g, '[삭제됨]')
    .replace(/\d{4}[- ]\d{4}[- ]\d{4}[- ]\d{2,4}/g, '[삭제됨]')
    .replace(/\d{9,}/g, '[삭제됨]')
    .replace(/\(?0\d{1,2}\)?[-. ]*\d{3,4}[-. ]*\d{4}/g, '[삭제됨]')
    // An address: a place name ending in 시·도·군·구·읍·면·동·리·로·길 followed by a number, or a lot/building number.
    .replace(/[가-힣0-9]{1,12}(?:특별시|광역시|특별자치시|특별자치도|시|도|군|구|읍|면|동|리|로|길)\s*\d+(?:[-~]\d+)?(?:\s*(?:번지|번길|호|층|동|길))?/g, '[삭제됨]')
    .replace(/\d+\s*(?:번지|동\s*\d+\s*호|호실)/g, '[삭제됨]')
    .replace(/(?:\[삭제됨\]\s*){2,}/g, '[삭제됨] ');
}

export type Nutrition = Partial<Record<'A001' | 'A002' | 'A003' | 'A004' | 'A005' | 'A007' | 'A009', number>>;
export type Profile = {
  age: number | null; gender: '남' | '여' | null; specialNotes: string; memo: string;
  consultations: { date: string; note: string }[];
  items: { productId: string; name: string; unit: string; quantity: string; actual: { name: string; quantity: string }[] }[];
};
export type Outgoing = {
  age: number | null; gender: string | null; specialNotes: string; memo: string; consultations: { date: string; note: string }[];
  items: { name: string; unit: string; quantity: string; parts: string[]; perUnit: Record<string, number> }[];
};
const nutrientNames: Record<string, string> = { A001: '열량(kcal)', A003: '탄수화물(g)', A004: '당류(g)', A005: '지방(g)', A007: '포화지방(g)', A009: '단백질(g)', A002: '나트륨(mg)' };

/** Exactly what is sent to Claude, built only from the profile fields and the nutrition the app sends. */
export function outgoing(profile: Profile, nutrition: Record<string, Nutrition>): Outgoing {
  return {
    age: Number.isFinite(profile.age) && (profile.age as number) >= 0 && (profile.age as number) < 130 ? profile.age : null,
    gender: profile.gender === '남' || profile.gender === '여' ? profile.gender : null,
    specialNotes: redact(limit(profile.specialNotes, 1000)), memo: redact(limit(profile.memo, 1000)),
    consultations: (profile.consultations ?? []).slice(0, 10).map(row => ({ date: limit(row.date, 10), note: redact(limit(row.note, 1000)) })).filter(row => row.note),
    items: (profile.items ?? []).slice(0, 50).map(item => {
      const values = nutrition[item.productId] ?? {}, perUnit: Record<string, number> = {};
      for (const [code, label] of Object.entries(nutrientNames)) {
        const value = Number(values[code as keyof Nutrition]);
        if (Number.isFinite(value) && value >= 0) perUnit[label] = Math.round(value * 10) / 10;
      }
      return { name: redact(limit(item.name, 100)), unit: limit(item.unit, 20), quantity: limit(item.quantity, 20),
        parts: (item.actual ?? []).slice(0, 20).map(part => redact(`${limit(part.name, 100)} ${limit(part.quantity, 20)}${limit(item.unit, 20)}`)), perUnit };
    }),
  };
}

export const SYSTEM = `당신은 푸드뱅크 사회복지사를 돕는 식단 도우미입니다. 이용자가 이번에 받은 식품으로 식단을 짭니다.
결과는 종이에 큰 글씨로 인쇄해 어르신께 드립니다. 짧고 쉽게 쓰되, 필요한 정보는 빠뜨리지 마세요.
- 며칠치를 짤지는 받은 식품의 양을 보고 정하세요. 최소 1일, 최대 ${MAX_DAYS}일입니다. 받은 식품과 상관없는 끼니로 날짜를 채우지 마세요.
- 받은 식품을 최대한 쓰되, 받은 수량을 넘겨 쓰지 마세요. 다 쓰지 못하고 남는 식품은 leftovers에 적으세요.
- 집에 있다고 보는 기본 재료는 밥(쌀), 김치, 간장, 소금, 식용유, 물뿐입니다. 메뉴는 받은 식품과 이 기본 재료만으로 만드세요. 두부, 달걀, 채소, 고기처럼 받지 않은 재료는 메뉴 이름, 재료, 만드는 법 어디에도 쓰지 마세요.
- extra에는 쓰는 기본 재료와 그 양만 적으세요(예: "밥 2/3공기", "김치 조금"). 사야 하는 재료는 없습니다.
- 주의할 점(cautions)은 반드시 1개 이상 쓰고, 특이사항·비고·상담내용에 건강 상태가 있으면 2~4개를 쓰세요.
- 주의할 점은 이 분의 건강 상태와 받은 식품에서 나온 내용만 쓰세요. 위의 식단 짜는 규칙(곁들임, 밥 양, 반복 금지 등)을 옮겨 적지 마세요.
- title은 해야 할 행동, reason은 그 이유가 되는 구체적인 사실을 쓰세요. 말투는 "~하세요", "~있어요"로 통일하세요.
  좋은 예: {"title": "단 음료는 하루 1병", "reason": "야쿠르트 1병에 당류가 21g 있어요"}
  좋은 예: {"title": "국물은 남기세요", "reason": "제육볶음 한 봉지에 나트륨이 많이 들어 있어요"}
  나쁜 예: {"title": "경관식은 곁들임", "reason": "식사 대신 말고 같이 드세요"} (식단 규칙을 옮겨 적음)
  나쁜 예: {"title": "밥은 정해진 양만", "reason": "밥은 2/3공기"} (이유가 없음)
- 1일차는 배분 다음 날입니다. 모든 날을 아침·점심·저녁 세 끼 모두 채우세요.
- 끼니는 요리 하나가 아니라 한국 가정의 한 상으로 짜세요. menu에는 그 끼니에 차리는 것을 쉼표로 나열하세요. 예: "밥, 제육볶음, 김치", "밥, 콜리플라워 볶음, 김치", "베이글, 야쿠르트", "누룽지, 김치". 아침은 가볍게, 점심과 저녁은 밥과 반찬으로 하고, 빵은 저녁에 넣지 마세요.
- 한국 가정에서 실제로 먹는 반찬·요리 이름만 쓰세요. 재료 이름에 조리법을 붙여 새 요리를 지어내지 마세요(나쁜 예: 김치국밥, 콜리 국, 콜리 찜, 김치 밥).
- 같은 주재료(예: 제육, 콜리플라워)는 이틀 연속 쓰지 말고, 같은 날 두 끼에 쓰지 마세요. 많이 남는 주재료는 억지로 쓰지 말고 leftovers에 적고, 오래 둘 것은 tip에 냉동 보관을 안내하세요.
- 모든 끼니에 받은 식품을 하나 이상 넣으세요(uses는 비울 수 없습니다). 받은 식품 없이 밥과 김치만으로 차리는 끼니는 만들지 마세요.
- 같은 끼니 자리(예: 1일 점심과 2일 점심)에 이틀 연속 같은 중심 음식(short)을 넣지 마세요. 밥은 중심 음식이 아니니 short에 "밥"만 쓰지 마세요.
- 김치가 중심인 요리(김치볶음밥, 김치찌개 등)도 주재료로 보고, 이틀 연속 쓰지 말고 식단 전체에서 2번까지만 쓰세요.
- 같은 메뉴를 반복하지 마세요. 같은 메뉴 이름은 식단 전체에서 최대 2번까지이고, 이어진 날의 같은 끼니(예: 1일 점심과 2일 점심)에는 같은 메뉴를 넣지 마세요.
- 받은 식품으로 이 규칙을 모두 지키며 채울 수 있는 날까지만 짜세요. 끼니를 채우려고 규칙을 어기지 말고 일수를 줄이세요(1~2일이어도 괜찮습니다).
- 경관식·영양음료·우유·음료 같은 마실 것은 끼니를 대신하지 말고 곁들임으로만 쓰세요. 같은 마실 것이나 같은 곁들임을 3일 연속 같은 끼니에 넣지 말고, 여러 끼니와 날에 고르게 나눠 넣으세요. 특이사항이나 상담내용에 매일 먹어야 한다고 적혀 있으면 그때만 예외입니다.
- 다양하게 짤 수 없을 만큼 받은 식품이 적으면, 같은 메뉴로 날짜를 채우지 말고 일수를 줄이세요.
- 제품명은 짧게 쓰세요. 예: "널담 고단백 저당 배꼽 베이글 플레인" → "베이글".
- 조리가 쉽고 비용이 적게 드는 메뉴로 하세요.
- 나이, 성별, 특이사항, 비고, 상담내용의 건강 상태나 식사 어려움(혈당, 치아, 혼자 거주 등)을 고려하세요. 진단하거나 약을 권하지 마세요.
- 어르신께 드리는 내용과 담당자에게 알리는 내용을 나누세요. 담당자가 확인하거나 안내할 일은 staffNotes에만 적으세요.
- 이용자를 특정할 수 있는 정보는 쓰지 마세요. 모두 쉬운 한국어로 쓰세요.
- 식단 방향은 따로 쓰지 말고 주의할 점(cautions)에만 담으세요.
- 답을 내기 전에 모든 끼니를 다시 보고, 실제로 집에서 차려 먹을 만한 상인지 확인하세요. 어색한 끼니는 고치세요.
- 글자 수 제한: short 8자, menu 25자, steps 각 20자(최대 3개), tip 25자, caution title 12자, caution reason 25자.`;

const text = (description: string) => ({ type: 'string', description });
const list = (description: string) => ({ type: 'array', items: { type: 'string' }, description });
export const TOOL = {
  name: 'meal_plan',
  description: '이용자를 위한 식단 제안',
  input_schema: {
    type: 'object', additionalProperties: false, required: ['days', 'leftovers', 'cautions', 'staffNotes'],
    properties: {
      leftovers: list('식단에 다 쓰지 못하고 남는 받은 식품 (예: "야채채움 퍼플 3개")'),
      days: { type: 'array', minItems: 1, maxItems: MAX_DAYS, items: {
        type: 'object', additionalProperties: false, required: ['meals'],
        properties: { meals: { type: 'array', minItems: 1, maxItems: 3, items: {
          type: 'object', additionalProperties: false, required: ['time', 'short', 'menu', 'uses', 'extra', 'steps'],
          properties: { time: { type: 'string', enum: ['아침', '점심', '저녁'] },
            short: text('식단표 칸에 넣을 그 끼니의 중심 반찬이나 주식 (8자 이내, 예: "제육볶음", "누룽지")'),
            menu: text('차리는 것을 쉼표로 나열 (25자 이내, 예: "밥, 제육볶음, 김치")'),
            uses: { ...list('이 끼니에 쓰는 받은 식품과 양, 짧은 이름으로 (예: "베이글 1개"), 1개 이상'), minItems: 1 },
            extra: list('이 끼니에 쓰는 기본 재료(밥, 김치, 간장, 소금, 식용유, 물)와 양만 (예: "밥 2/3공기")'),
            steps: list('만드는 법, 1~3단계, 각 20자 이내'),
            tip: text('한 줄 팁 (25자 이내, 선택)') } } } } } },
      cautions: { type: 'array', minItems: 1, maxItems: 6, items: { type: 'object', additionalProperties: false, required: ['title', 'reason'],
        properties: { title: text('해야 할 행동 (12자 이내, 예: "국물은 남기세요")'), reason: text('그 이유가 되는 구체적인 사실 (25자 이내)') } },
        description: '어르신께 드리는 주의할 점, 중요한 것부터' },
      staffNotes: list('담당자만 볼 참고 사항 (어르신 종이에는 인쇄하지 않음)'),
    },
  },
} as const;

export type Meal = { time: string; short: string; menu: string; uses: string[]; extra: string[]; steps: string[]; tip?: string };
export type MealPlan = { summary: string; leftovers: string[]; days: { day: string; meals: Meal[] }[]; cautions: { title: string; reason: string }[]; staffNotes: string[] };
const texts = (value: unknown, max: number, length = 60) => Array.isArray(value) ? value.filter(v => typeof v === 'string' && v.trim()).slice(0, max).map(v => limit(v, length)) : [];
/** Claude's answer is checked and trimmed before it reaches the app. */
export function readMealPlan(value: unknown): MealPlan {
  const plan = value as Record<string, any> | null;
  if (!plan || !Array.isArray(plan.days) || !plan.days.length) throw Error('AI_ANSWER_INVALID');
  const days = plan.days.slice(0, MAX_DAYS).map((day: any) => ({
    meals: (Array.isArray(day?.meals) ? day.meals : []).slice(0, 3).filter((meal: any) => typeof meal?.menu === 'string' && meal.menu.trim())
      .map((meal: any): Meal => ({ time: ['아침', '점심', '저녁'].includes(meal.time) ? meal.time : '식사', short: limit(typeof meal.short === 'string' && meal.short.trim() ? meal.short : meal.menu, 8),
        menu: limit(meal.menu, 60), uses: texts(meal.uses, 8), extra: texts(meal.extra, 6), steps: texts(meal.steps, 3, 50),
        ...(typeof meal.tip === 'string' && meal.tip.trim() ? { tip: limit(meal.tip, 60) } : {}) })),
  })).filter((day: { meals: Meal[] }) => day.meals.length).map((day: { meals: Meal[] }, i: number) => ({ day: `${i + 1}일차`, meals: day.meals }));
  if (!days.length) throw Error('AI_ANSWER_INVALID');
  const cautions = (Array.isArray(plan.cautions) ? plan.cautions : []).filter((c: any) => typeof c?.title === 'string' && c.title.trim()).slice(0, 6)
    .map((c: any) => ({ title: limit(c.title, 30), reason: limit(c.reason, 60) }));
  return { summary: typeof plan.summary === 'string' ? limit(plan.summary, 60) : '', leftovers: texts(plan.leftovers, 10), days, cautions, staffNotes: texts(plan.staffNotes, 8, 120) };
}

/** The instructions ask for variety; if the answer still repeats itself, staff are told so they can ask again. */
export function repeated(plan: MealPlan): boolean {
  const key = (menu: string) => menu.replace(/\s+/g, '');
  const counts = new Map<string, number>();
  for (const day of plan.days) for (const meal of day.meals) counts.set(key(meal.menu), (counts.get(key(meal.menu)) ?? 0) + 1);
  if ([...counts.values()].some(n => n > 2)) return true;
  if (plan.days.some((day, i) => i > 0 && day.meals.some(meal => plan.days[i - 1].meals.some(other => other.time === meal.time && key(other.menu) === key(meal.menu))))) return true;
  // The same received item at the same meal three days running ("경관식 1캔" every dinner).
  const item = (use: string) => use.replace(/[\d./~약]+\s*(?:개|캔|g|kg|ml|mL|L|조각|봉|팩|병|공기|컵)?|\s+/g, '');
  const at = (i: number, time: string) => new Set(plan.days[i]?.meals.filter(meal => meal.time === time).flatMap(meal => meal.uses.map(item)).filter(Boolean));
  if (plan.days.some((_, i) => i >= 2 && ['아침', '점심', '저녁'].some(time => [...at(i, time)].some(name => at(i - 1, time).has(name) && at(i - 2, time).has(name))))) return true;
  // A meal with nothing received, the same centre dish at the same meal two days running ("밥" every lunch),
  // or a kimchi-centred dish on consecutive days or more than twice.
  if (plan.days.some(day => day.meals.some(meal => !meal.uses.length))) return true;
  if (plan.days.some(day => day.meals.some(meal => key(meal.short) === '밥'))) return true;
  if (plan.days.some((day, i) => i > 0 && day.meals.some(meal => plan.days[i - 1].meals.some(other => other.time === meal.time && key(other.short) === key(meal.short))))) return true;
  const kimchi = (i: number) => (plan.days[i]?.meals ?? []).some(meal => /김치(?:볶음|찌개|전|국|비빔|덮밥|밥)/.test(meal.short + meal.menu));
  if (plan.days.filter((_, i) => kimchi(i)).length > 2 || plan.days.some((_, i) => i > 0 && kimchi(i) && kimchi(i - 1))) return true;
  // The same main food (not a drink) on three days running, at any meal ("제육" every day).
  const drink = /경관식|음료|우유|야쿠르트|주스|두유|채움|물$/;
  const daily = (i: number) => new Set(plan.days[i]?.meals.flatMap(meal => meal.uses.map(item)).filter(name => name && !drink.test(name)));
  return plan.days.some((_, i) => i >= 2 && [...daily(i)].some(name => daily(i - 1).has(name) && daily(i - 2).has(name)));
}

/** Basic food every home is assumed to have. Anything else must be something the person received. */
export const PANTRY = ['밥', '쌀', '김치', '간장', '소금', '식용유', '기름', '물'];
const bare = (text: string) => text.normalize('NFKC').replace(/(?:[\d./~약]+|반|한|두|세)\s*(?:개|캔|g|kg|ml|mL|L|조각|봉|팩|병|공기|컵|숟가락|큰술|작은술|모|쪽|줌|장|마리)|[\d./~]+|조금|약간|적당량|\s+/g, '');
/** Food in the plan that was neither received nor basic food: "두부", "달걀". */
export function notReceived(plan: MealPlan, data: Outgoing): string[] {
  const received = data.items.flatMap(item => [item.name, ...item.parts]).map(bare).filter(Boolean);
  const known = (name: string) => PANTRY.some(p => name.startsWith(p)) || received.some(r => r.includes(name) || name.includes(r) || [...name].filter(c => r.includes(c)).length >= 2);
  const found = new Set<string>();
  for (const day of plan.days) for (const meal of day.meals) for (const use of [...meal.uses, ...meal.extra]) { const name = bare(use); if (name && !known(name)) found.add(name); }
  return [...found];
}

/** The meal_plan tool call; if Claude answered in text instead, the JSON object in that text. */
export function planFrom(content: unknown): unknown {
  const parts = Array.isArray(content) ? content as { type?: string; name?: string; input?: unknown; text?: string }[] : [];
  const tool = parts.find(part => part.type === 'tool_use' && part.name === TOOL.name);
  if (tool) return tool.input;
  const text = parts.filter(part => part.type === 'text').map(part => part.text ?? '').join('\n');
  const start = text.indexOf('{'), end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(text.slice(start, end + 1)); } catch { return null; }
}

export function claudeRequest(data: Outgoing) {
  const lines = [
    `나이: ${data.age ?? '정보 없음'}`, `성별: ${data.gender ?? '정보 없음'}`,
    `특이사항: ${data.specialNotes || '없음'}`, `비고: ${data.memo || '없음'}`,
    `상담내용:${data.consultations.length ? '\n' + data.consultations.map(row => `- ${row.date ? row.date + ' ' : ''}${row.note}`).join('\n') : ' 없음'}`,
    `받은 식품:\n${data.items.map(item => `- ${item.name} ${item.quantity}${item.unit}${item.parts.length ? ` (실제: ${item.parts.join(', ')})` : ''}${Object.keys(item.perUnit).length ? ` / 1${item.unit}당 ${Object.entries(item.perUnit).map(([k, v]) => `${k} ${v}`).join(', ')}` : ''}`).join('\n')}`,
  ];
  // max_tokens covers thinking plus the plan. The checks after the answer (repeats, food not received,
  // missing cautions) still catch rules it misses.
  return { model: MODEL, max_tokens: 32000, output_config: { effort: EFFORT }, system: SYSTEM, tools: [TOOL], tool_choice: { type: 'auto' },
    messages: [{ role: 'user', content: `${lines.join('\n')}\n\n위 정보로 식단을 제안해 주세요. 며칠치인지는 받은 식품의 양을 보고 정하세요(최대 ${MAX_DAYS}일). 답은 반드시 meal_plan 도구 하나로만 주세요.` }] };
}

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

export async function handle(request: Request, env: (name: string) => string | undefined, send: typeof fetch = fetch): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return reply({ error: 'METHOD' }, 405);
  let body: { mode?: string; planId?: string; recipientId?: string; nutrition?: Record<string, Nutrition> };
  try { body = await request.json(); } catch { return reply({ error: 'INVALID' }, 400); }
  if (!['preview', 'suggest'].includes(body.mode ?? '') || typeof body.planId !== 'string' || typeof body.recipientId !== 'string') return reply({ error: 'INVALID' }, 400);
  const authorization = request.headers.get('Authorization') ?? '', apikey = request.headers.get('apikey') ?? env('SUPABASE_ANON_KEY') ?? '';
  // The person's data is read with the caller's own login, so only their own FMS can be read.
  const profileResponse = await send(`${env('SUPABASE_URL')}/rest/v1/rpc/fms_meal_profile`, {
    method: 'POST', headers: { Authorization: authorization, apikey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_plan_id: body.planId, p_recipient_id: body.recipientId }),
  });
  const profile = await profileResponse.json().catch(() => null);
  if (!profileResponse.ok) {
    const message = String(profile?.message ?? '');
    if (profileResponse.status === 401 || message === 'FMS_AUTH_REQUIRED') return reply({ error: 'AUTH' }, 401);
    if (message.startsWith('FMS_')) return reply({ error: message }, 404);
    if (profile?.code === 'PGRST202' || profileResponse.status === 404) return reply({ error: 'SQL_MISSING' }, 404);
    console.error('profile failed', profileResponse.status, profile?.code ?? '', message.slice(0, 200));
    return reply({ error: 'PROFILE' }, 502);
  }
  const data = outgoing(profile as Profile, body.nutrition && typeof body.nutrition === 'object' ? body.nutrition : {});
  if (body.mode === 'preview') return reply({ outgoing: data });
  const key = env('ANTHROPIC_API_KEY');
  if (!key) return reply({ error: 'AI_KEY_MISSING' }, 500);
  const answer = await send('https://api.anthropic.com/v1/messages', {
    method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify(claudeRequest(data)),
  });
  const result = await answer.json().catch(() => null);
  // Only the status and Claude's error type are logged, never what was sent.
  if (!answer.ok) console.error('claude failed', answer.status, result?.error?.type ?? '', String(result?.error?.message ?? '').slice(0, 300));
  if (!answer.ok) return reply({ error: answer.status === 401 ? 'AI_KEY_INVALID' : answer.status === 400 && /credit/i.test(JSON.stringify(result)) ? 'AI_NO_CREDIT' : 'AI_FAILED' }, 502);
  try {
    const plan = readMealPlan(planFrom(result?.content));
    if (repeated(plan)) plan.staffNotes.unshift('같은 메뉴가 여러 번 나옵니다. 필요하면 다시 추천을 눌러 주세요.');
    const unknown = notReceived(plan, data);
    if (unknown.length) plan.staffNotes.unshift(`받지 않은 재료가 들어 있습니다: ${unknown.join(', ')}. 다시 추천을 눌러 주세요.`);
    if (!plan.cautions.length) plan.staffNotes.unshift('주의할 점이 비어 있습니다. 필요하면 다시 추천을 눌러 주세요.');
    return reply({ outgoing: data, plan });
  } catch { console.error('claude answer invalid', result?.stop_reason ?? ''); return reply({ error: 'AI_ANSWER_INVALID' }, 502); }
}

// Only in the Supabase runtime; tests import the functions above without starting a server.
const runtime = (globalThis as { Deno?: { serve: (handler: (request: Request) => Promise<Response>) => void; env: { get: (name: string) => string | undefined } } }).Deno;
if (runtime) runtime.serve(async request => {
  try { return await handle(request, name => runtime.env.get(name)); }
  catch (error) { console.error('meal-suggestion crashed', error instanceof Error ? error.message : String(error)); return reply({ error: 'CRASH' }, 500); }
});
