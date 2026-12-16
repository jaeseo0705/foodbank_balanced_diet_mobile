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

export const MODEL = 'claude-sonnet-5-5';
export const DAYS = 3;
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

export const SYSTEM = `당신은 푸드뱅크 사회복지사를 돕는 식단 도우미입니다. 이용자가 이번에 받은 식품으로 ${DAYS}일 동안의 아침·점심·저녁 식단을 제안합니다.
- 받은 식품을 최대한 활용하되, 받은 수량을 넘겨 쓰지 마세요.
- 쌀, 김치, 간장, 소금, 식용유 같은 기본 재료 외에 필요한 재료는 extra에만 적고 최소한으로 하세요.
- 조리가 쉽고 비용이 적게 드는 메뉴로 하세요.
- 나이, 성별, 특이사항, 비고, 상담내용에 적힌 건강 상태나 식사 어려움(예: 혈당 관리, 치아 문제)을 고려하세요. 진단하거나 약을 권하지는 마세요.
- 이용자를 특정할 수 있는 정보는 받지 않았고, 결과에도 쓰지 마세요.
- 모든 내용은 쉬운 한국어로 쓰세요.`;

export const TOOL = {
  name: 'meal_plan',
  description: '이용자를 위한 식단 제안',
  input_schema: {
    type: 'object', additionalProperties: false, required: ['summary', 'days', 'cautions'],
    properties: {
      summary: { type: 'string', description: '이 식단의 방향을 한두 문장으로' },
      days: { type: 'array', minItems: 1, maxItems: 7, items: {
        type: 'object', additionalProperties: false, required: ['day', 'meals'],
        properties: { day: { type: 'string', description: '예: 1일차' }, meals: { type: 'array', minItems: 1, maxItems: 3, items: {
          type: 'object', additionalProperties: false, required: ['time', 'menu', 'uses', 'extra'],
          properties: { time: { type: 'string', enum: ['아침', '점심', '저녁'] }, menu: { type: 'string' },
            uses: { type: 'array', items: { type: 'string' }, description: '사용한 받은 식품' },
            extra: { type: 'array', items: { type: 'string' }, description: '기본 재료 외에 더 필요한 재료' },
            tip: { type: 'string', description: '조리나 섭취 요령(선택)' } } } } } } },
      cautions: { type: 'array', items: { type: 'string' }, description: '건강 상태와 관련해 주의할 점' },
    },
  },
} as const;

export type MealPlan = { summary: string; days: { day: string; meals: { time: string; menu: string; uses: string[]; extra: string[]; tip?: string }[] }[]; cautions: string[] };
const texts = (value: unknown, max: number) => Array.isArray(value) ? value.filter(v => typeof v === 'string' && v.trim()).slice(0, max).map(v => limit(v, 200)) : [];
/** Claude's answer is checked and trimmed before it reaches the app. */
export function readMealPlan(value: unknown): MealPlan {
  const plan = value as Partial<MealPlan> | null;
  if (!plan || typeof plan.summary !== 'string' || !Array.isArray(plan.days) || !plan.days.length) throw Error('AI_ANSWER_INVALID');
  const days = plan.days.slice(0, 7).map((day, i) => ({
    day: limit(day?.day, 20) || `${i + 1}일차`,
    meals: (Array.isArray(day?.meals) ? day.meals : []).slice(0, 3).filter(meal => typeof meal?.menu === 'string' && meal.menu.trim())
      .map(meal => ({ time: ['아침', '점심', '저녁'].includes(meal.time) ? meal.time : '식사', menu: limit(meal.menu, 200), uses: texts(meal.uses, 10), extra: texts(meal.extra, 10), ...(typeof meal.tip === 'string' && meal.tip.trim() ? { tip: limit(meal.tip, 300) } : {}) })),
  })).filter(day => day.meals.length);
  if (!days.length) throw Error('AI_ANSWER_INVALID');
  return { summary: limit(plan.summary, 500), days, cautions: texts(plan.cautions, 10) };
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
  return { model: MODEL, max_tokens: 8000, system: SYSTEM, tools: [TOOL], tool_choice: { type: 'auto' },
    messages: [{ role: 'user', content: `${lines.join('\n')}\n\n위 정보로 ${DAYS}일 식단을 제안해 주세요. 답은 반드시 meal_plan 도구 하나로만 주세요.` }] };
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
    return reply({ outgoing: data, plan: readMealPlan(planFrom(result?.content)) });
  } catch { console.error('claude answer invalid', result?.stop_reason ?? ''); return reply({ error: 'AI_ANSWER_INVALID' }, 502); }
}

// Only in the Supabase runtime; tests import the functions above without starting a server.
const runtime = (globalThis as { Deno?: { serve: (handler: (request: Request) => Promise<Response>) => void; env: { get: (name: string) => string | undefined } } }).Deno;
if (runtime) runtime.serve(async request => {
  try { return await handle(request, name => runtime.env.get(name)); }
  catch (error) { console.error('meal-suggestion crashed', error instanceof Error ? error.message : String(error)); return reply({ error: 'CRASH' }, 500); }
});
