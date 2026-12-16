import { buildInventory, type InventoryItem } from './fmsInventory';
import type { FmsFood } from './nutritionValidation';
import { readPublicFoods, type PublicFood } from './publicFood';
import type { NutritionRegistration } from './nutritionNormalization';
import { readReceivedItems, trimReceived, validateReceived, type ReceivedItem, type ReceivedItemsReply } from './receivedItems';
import { buildDistributionStock, distributionCollections } from './distributionStock';
import type { DistributionStock } from './distribution.types';
import { readPlans, validatePlan, type DistributionPlan, type PlanItem } from './distributionPlan';
import { SaveResultUnknownError } from './saveResult';
import { readMealSuggestion, type MealSuggestionReply } from './mealSuggestion';
// Same public client configuration as FMS. Never use a service_role/secret key.
const baseUrl = 'https://aqbmgufdixxhvtmmrwyp.supabase.co';
const publicKey = 'sb_publishable_AUZp6KJ0LDAaWrBMIS3n_g_PfrKVRAy';
type Session = { access_token: string; refresh_token: string; expires_at: number; user: { id: string } };
export type FmsClient = ReturnType<typeof createFmsClient>;
export function createFmsClient(onExpired: () => void) {
  let session: Session | null = null, generation = 0;
  let refreshing: Promise<string> | undefined;
  const clear = () => { generation++; session = null; refreshing = undefined; };
  const expire = () => { clear(); onExpired(); };
  async function request(path: string, options: { body?: unknown; token?: string; timeoutMs?: number } = {}) {
    const requestGeneration = generation;
    const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 25000);
    try {
      const response = await fetch(baseUrl + path, {
        method: options.body === undefined ? 'GET' : 'POST', signal: controller.signal,
        headers: { apikey: publicKey, 'Content-Type': 'application/json', ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}) },
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      });
      const data = await response.json();
      if (!response.ok) {
        if (path.startsWith('/functions/v1/meal-suggestion')) {
          const code = String(data?.error ?? '');
          if (response.status === 404 && !code) throw Error('식단 추천 서버 기능이 아직 배포되지 않았습니다. 관리자에게 확인해 주세요.');
          if (code === 'SQL_MISSING') throw Error('식단 추천 기능의 SQL이 아직 적용되지 않았습니다. 관리자에게 확인해 주세요.');
          if (code === 'FMS_RECEIVED_NOT_CHECKED') throw Error('받은 물품을 먼저 확인해 주세요.');
          if (code === 'FMS_RECIPIENT_NOT_FOUND') throw Error('FMS에서 지원 중인 이용자인지 확인해 주세요.');
          if (code === 'AI_KEY_MISSING' || code === 'AI_KEY_INVALID') throw Error('식단 추천 AI의 키 설정을 확인해 주세요.');
          if (code === 'AI_NO_CREDIT') throw Error('AI 사용 크레딧이 부족합니다. 관리자에게 확인해 주세요.');
          if (code === 'AUTH' || response.status === 401) throw Error('식단 추천 서버에서 로그인을 확인하지 못했습니다. 다시 로그인하거나 관리자에게 확인해 주세요.');
          // The reason code helps find the cause in the server log; it holds no personal data.
          const reasons: Record<string, string> = { AI_FAILED: 'AI 응답 오류', AI_ANSWER_INVALID: 'AI 답 형식 오류', PROFILE: '이용자 정보 읽기 오류', INVALID: '요청 형식 오류' };
          throw Error(`식단 추천을 받지 못했습니다. 잠시 후 다시 시도해 주세요. (${reasons[code] ?? `서버 오류 ${response.status}`}${code && !reasons[code] ? ` ${code}` : ''})`);
        }
        if (options.token && response.status === 401) { if (generation === requestGeneration) expire(); throw Error('로그인이 만료됐습니다. 다시 로그인해 주세요.'); }
        if (path.startsWith('/auth/')) throw Error('FMS 계정의 이메일과 비밀번호를 확인해 주세요.');
        if (path.endsWith('/fms_set_product_nutrition_mode')) {
          if (data?.code === 'PGRST202' || (response.status === 404 && !data?.message?.startsWith('FMS_'))) throw Error('혼합 물품 설정 기능의 SQL이 아직 적용되지 않았습니다. 관리자에게 확인해 주세요.');
          if (data?.message === 'FMS_NUTRITION_POLICY_REVISION_CONFLICT') throw Error('다른 화면에서 등록 대상 설정이 변경됐습니다. 물품을 새로고침한 뒤 확인해 주세요.');
          if (data?.message === 'FMS_PRODUCT_NOT_FOUND') throw Error('설정할 물품을 찾지 못했습니다. 물품을 새로고침해 주세요.');
          throw Error('혼합 물품 설정을 처리하지 못했습니다. 다시 불러온 뒤 확인해 주세요.');
        }
        if (path.endsWith('_received_items')) {
          if (data?.code === 'PGRST202' || (response.status === 404 && !data?.message?.startsWith('FMS_'))) throw Error('받은 물품 확인 기능의 SQL이 아직 적용되지 않았습니다. 관리자에게 확인해 주세요.');
          if (data?.message === 'FMS_RECEIVED_REVISION_CONFLICT') throw Error('다른 화면에서 받은 물품이 변경됐거나 이전 저장이 완료됐을 수 있습니다. 이용자를 다시 선택해 확인해 주세요.');
          if (data?.message === 'FMS_PLAN_NOT_FOUND') throw Error('배분안이 삭제됐습니다. 배분안을 다시 선택해 주세요.');
          if (data?.message === 'FMS_RECIPIENT_NOT_FOUND') throw Error('FMS에서 지원 중인 이용자인지 확인해 주세요.');
          throw Error(`받은 물품을 ${path.includes('_save_') ? '저장하지' : path.includes('_delete_') ? '삭제하지' : '불러오지'} 못했습니다. 다시 시도해 주세요.`);
        }
        if (path.endsWith('_distribution_plans') || path.endsWith('_distribution_plan')) {
          if (data?.code === 'PGRST202' || (response.status === 404 && !data?.message?.startsWith('FMS_'))) throw Error('배분안 저장 기능의 SQL이 아직 적용되지 않았습니다. 관리자에게 확인해 주세요.');
          if (data?.message === 'FMS_PLAN_REVISION_CONFLICT') throw Error('다른 화면에서 배분안이 변경됐거나 이전 저장이 완료됐을 수 있습니다. 배분안 목록을 새로고침해 확인해 주세요.');
          throw Error(`배분안을 ${path.endsWith('_plans') ? '불러오지' : path.includes('_delete_') ? '삭제하지' : '저장하지'} 못했습니다. 다시 시도해 주세요.`);
        }
        const deletingNutrition = path.endsWith('/fms_delete_product_nutrition');
        if (deletingNutrition || path.endsWith('/fms_save_product_nutrition')) {
          if (data?.code === 'PGRST202' || (response.status === 404 && !data?.message?.startsWith('FMS_'))) throw Error(`영양정보 ${deletingNutrition ? '삭제' : '저장'} 기능의 SQL이 아직 적용되지 않았습니다. 관리자에게 확인해 주세요.`);
          if (data?.message === 'FMS_NUTRITION_REVISION_CONFLICT') throw Error('다른 화면에서 영양정보가 변경됐거나 이전 저장이 완료됐을 수 있습니다. 물품 선택에서 새로고침한 뒤 확인해 주세요.');
          if (data?.message === 'FMS_PRODUCT_UNIT_CONFLICT') throw Error('FMS 물품의 기준단위가 변경됐습니다. 물품을 다시 선택해 주세요.');
          if (data?.message === 'FMS_PRODUCT_NOT_FOUND') throw Error(`${deletingNutrition ? '삭제' : '저장'}할 물품을 찾지 못했습니다. 물품을 다시 선택해 주세요.`);
          if (data?.message === 'FMS_NUTRITION_NOT_FOUND') throw Error('삭제할 영양정보가 없습니다. 물품을 새로고침해 주세요.');
          // An older save function accepts only converted public DB totals.
          if (data?.message === 'FMS_NUTRITION_INVALID' && (options.body as { p_nutrition?: NutritionRegistration } | undefined)?.p_nutrition?.origin === 'reference')
            throw Error('유사 식품의 영양정보를 저장하지 못했습니다. 최신 SQL이 적용됐는지 관리자에게 확인해 주세요.');
          throw Error(deletingNutrition ? '영양정보를 삭제하지 못했습니다. 물품을 확인해 주세요.' : '영양정보를 저장하지 못했습니다. 물품과 입력값을 확인해 주세요.');
        }
        if (response.status === 403) throw Error('자료 조회 권한을 확인해 주세요.');
        throw Error('FMS 자료를 불러오지 못했습니다. 다시 시도해 주세요.');
      }
      return data;
    } catch (error) {
      if (error instanceof TypeError || (error instanceof Error && error.name === 'AbortError')) throw Object.assign(Error('인터넷 연결을 확인한 뒤 다시 시도해 주세요.'), { noAnswer: true });
      throw error;
    } finally { clearTimeout(timeout); }
  }
  function accept(data: any): Session {
    if (!data?.access_token || !data?.refresh_token || !data?.user?.id) throw Error('로그인 응답을 확인하지 못했습니다.');
    return { access_token: data.access_token, refresh_token: data.refresh_token, user: { id: data.user.id }, expires_at: Number(data.expires_at) || Date.now() / 1000 + Number(data.expires_in || 3600) };
  }
  async function signIn(email: string, password: string) {
    clear(); const current = generation;
    const data = await request('/auth/v1/token?grant_type=password', { body: { email: email.trim(), password } });
    if (generation !== current) throw Error('로그인을 다시 시도해 주세요.');
    session = accept(data);
  }
  async function token(): Promise<string> {
    if (!session) { expire(); throw Error('다시 로그인해 주세요.'); }
    if (session.expires_at * 1000 > Date.now() + 60000) return session.access_token;
    if (!refreshing) {
      const current = generation, saved = session;
      refreshing = request('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: saved.refresh_token } }).then(data => {
        if (generation !== current) throw Error('다시 로그인해 주세요.');
        const next = accept(data);
        if (next.user.id !== saved.user.id) throw Error('계정 확인이 필요합니다. 다시 로그인해 주세요.');
        session = next; return next.access_token;
      }).catch(error => { if (generation === current) expire(); throw error; }).finally(() => { if (generation === current) refreshing = undefined; });
    }
    return refreshing;
  }
  async function loadProducts(): Promise<FmsFood[]> {
    const jwt = await token(), current = generation, userId = session!.user.id;
    // PostgREST projects only the products collection; donor/user/profile data stays on the server.
    const select = 'revision,products:payload->records->collections->products';
    const rows = await request(`/rest/v1/fms_states?select=${encodeURIComponent(select)}&user_id=eq.${encodeURIComponent(userId)}`, { token: jwt });
    if (generation !== current) throw Error('다시 로그인해 주세요.');
    if (!Array.isArray(rows) || rows.length > 1) throw Error('FMS 자료 형식을 확인해 주세요.');
    if (!rows.length) return [];
    if (!Array.isArray(rows[0].products)) throw Error('FMS 물품 자료 형식을 확인해 주세요.');
    return rows[0].products.map((p: any) => {
      if (!p || !['string', 'number'].includes(typeof p.id) || typeof p.name !== 'string') throw Error('FMS 물품 자료 형식을 확인해 주세요.');
      return { id: String(p.id), name: p.name, workspaceUserId: userId,
        barcode: String(p.barcode ?? ''), category: String(p.category ?? ''), unit: String(p.unit ?? ''), brand: String(p.brand ?? ''), nutritionRevision: Number.isSafeInteger(p.nutritionRevision) && p.nutritionRevision >= 0 ? p.nutritionRevision : 0,
        nutritionRegistrationMode: p.nutritionRegistrationMode === 'mixed' ? 'mixed' : 'individual',
        ...(p.nutrition !== undefined && p.nutrition !== null ? { nutrition: p.nutrition } : {}),
        nutritionPolicyRevision: Number.isSafeInteger(p.nutritionPolicyRevision) && p.nutritionPolicyRevision >= 0 ? p.nutritionPolicyRevision : 0 };
    });
  }
  async function loadInventory(): Promise<InventoryItem[]> {
    const jwt = await token(), current = generation, userId = session!.user.id;
    // Read only product and stock-ledger collections from a single revision.
    // Stock movements are read too, so each item can show its earliest remaining expiry date.
    const select = ['revision', ...distributionCollections.map(key => `${key}:payload->records->collections->${key}`)].join(',');
    const rows = await request(`/rest/v1/fms_states?select=${encodeURIComponent(select)}&user_id=eq.${encodeURIComponent(userId)}`, { token: jwt });
    if (generation !== current) throw Error('다시 로그인해 주세요.');
    if (!Array.isArray(rows) || rows.length > 1) throw Error('FMS 자료 형식을 확인해 주세요.');
    if (!rows.length) return [];
    const items = buildInventory(rows[0]);
    const earliest = new Map<string, { expiryDate: string; deadlineType: string }>();
    try {
      const stock = buildDistributionStock({ ...rows[0], stockMovements: rows[0].stockMovements ?? [] });
      for (const lot of stock.lots) {
        if (lot.quantity <= 0 || !lot.expiryDate) continue;
        const known = earliest.get(lot.productId);
        if (!known || lot.expiryDate < known.expiryDate) earliest.set(lot.productId, { expiryDate: lot.expiryDate, deadlineType: lot.deadlineType });
      }
    } catch { /* Totals stay available even if the per-date breakdown cannot be built. */ }
    return items.map(item => ({ ...item, expiryDate: earliest.get(item.id)?.expiryDate ?? '', deadlineType: earliest.get(item.id)?.deadlineType ?? '' }));
  }
  async function searchFoods(query: string, offset = 0): Promise<PublicFood[]> {
    const term = query.trim();
    if (!term || term.length > 100) throw Error('식품명을 1~100자로 입력해 주세요.');
    const jwt = await token(), current = generation;
    const rows = await request('/rest/v1/rpc/fms_food_search', {
      token: jwt, body: { p_query: term, p_limit: 30, p_offset: Math.max(0, Math.floor(offset)) },
    });
    if (generation !== current) throw Error('다시 로그인해 주세요.');
    return readPublicFoods(rows);
  }
  async function loadDistributionInventory(): Promise<DistributionStock> {
    const jwt = await token(), current = generation, userId = session!.user.id;
    // All stock events and product nutrition come from the same workspace revision.
    // This is read-only; making or editing a recommendation never creates a provision.
    const select = ['revision', ...distributionCollections.map(key => `${key}:payload->records->collections->${key}`)].join(',');
    const rows = await request(`/rest/v1/fms_states?select=${encodeURIComponent(select)}&user_id=eq.${encodeURIComponent(userId)}`, { token: jwt });
    if (generation !== current) throw Error('다시 로그인해 주세요.');
    if (!Array.isArray(rows) || rows.length > 1) throw Error('FMS 자료 형식을 확인해 주세요.');
    return rows.length ? buildDistributionStock({ ...rows[0], stockMovements: rows[0].stockMovements ?? [] })
      : { revision: 0, products: [], lots: [], warnings: [] };
  }
  async function writeNutrition(food: FmsFood, nutrition: NutritionRegistration | null, expectedRevision: number) {
    const jwt = await token(), current = generation;
    if (food.workspaceUserId !== session!.user.id) throw Error('현재 계정의 물품을 다시 선택해 주세요.');
    if (!food.unit?.trim()) throw Error('먼저 FMS에서 물품의 기준단위를 입력해 주세요.');
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw Error('물품의 저장 상태를 다시 확인해 주세요.');
    const endpoint = nutrition === null ? 'fms_delete_product_nutrition' : 'fms_save_product_nutrition';
    const reply = await request(`/rest/v1/rpc/${endpoint}`, { token: jwt, body: {
      p_product_id: food.id, p_expected_nutrition_revision: expectedRevision,
      p_expected_unit: food.unit, ...(nutrition === null ? {} : { p_nutrition: nutrition }),
    } }).catch(error => {
      // No connection, a timeout or an unreadable answer: the save itself may still have gone through.
      if (nutrition !== null && (error instanceof SyntaxError || (error as { noAnswer?: boolean }).noAnswer)) throw new SaveResultUnknownError('저장 결과를 확인하지 못했습니다.');
      throw error;
    });
    if (generation !== current) throw Error('다시 로그인해 주세요.');
    if (!reply || !Number.isSafeInteger(reply.nutrition_revision) || reply.nutrition_revision !== expectedRevision + 1) throw nutrition === null ? Error('삭제 결과를 확인하지 못했습니다. 물품을 다시 선택해 확인해 주세요.') : new SaveResultUnknownError('저장 결과를 확인하지 못했습니다.');
    return reply.nutrition_revision as number;
  }
  const saveNutrition = (food: FmsFood, nutrition: NutritionRegistration, expectedRevision: number) =>
    writeNutrition(food, nutrition, expectedRevision);
  const deleteNutrition = (food: FmsFood, expectedRevision: number) =>
    writeNutrition(food, null, expectedRevision);
  async function setNutritionRegistrationMode(food: FmsFood, mode: 'individual' | 'mixed'): Promise<number> {
    const jwt = await token(), current = generation;
    if (food.workspaceUserId !== session!.user.id) throw Error('현재 계정의 물품을 다시 선택해 주세요.');
    const expectedRevision = food.nutritionPolicyRevision ?? 0;
    if (!['individual', 'mixed'].includes(mode) || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || expectedRevision >= Number.MAX_SAFE_INTEGER) throw Error('물품 설정을 새로고침한 뒤 확인해 주세요.');
    const reply = await request('/rest/v1/rpc/fms_set_product_nutrition_mode', { token: jwt, body: {
      p_product_id: food.id, p_expected_policy_revision: expectedRevision, p_mode: mode,
    } });
    if (generation !== current) throw Error('다시 로그인해 주세요.');
    if (!reply || !Number.isSafeInteger(reply.nutrition_policy_revision) || reply.nutrition_policy_revision !== expectedRevision + 1) throw Error('설정 결과를 확인하지 못했습니다. 물품을 새로고침해 주세요.');
    return reply.nutrition_policy_revision;
  }
  // Returns only names of supported recipients and what was confirmed for this plan.
  async function loadReceivedItems(planId: string): Promise<ReceivedItemsReply> {
    const jwt = await token(), current = generation;
    const reply = await request('/rest/v1/rpc/fms_received_items', { token: jwt, body: { p_plan_id: planId } });
    if (generation !== current) throw Error('다시 로그인해 주세요.');
    return readReceivedItems(reply);
  }
  async function saveReceivedItems(planId: string, recipientId: string, expectedRevision: number, items: ReceivedItem[]): Promise<{ revision: number; updatedAt: string }> {
    validateReceived(items);
    const snapshot = trimReceived(items), jwt = await token(), current = generation;
    const reply = await request('/rest/v1/rpc/fms_save_received_items', { token: jwt, body: { p_plan_id: planId, p_recipient_id: recipientId, p_expected_revision: expectedRevision, p_items: snapshot } });
    if (generation !== current) throw Error('다시 로그인해 주세요.');
    if (!reply || reply.revision !== expectedRevision + 1 || typeof reply.updated_at !== 'string') throw Error('저장 결과를 확인하지 못했습니다. 이용자를 다시 선택해 확인해 주세요.');
    return { revision: reply.revision, updatedAt: reply.updated_at };
  }
  // Puts a person on the plan's meal request list, or clears what was checked while keeping them on it.
  async function saveMealRequest(planId: string, recipientId: string, expectedRevision: number): Promise<void> {
    const jwt = await token(), current = generation;
    const reply = await request('/rest/v1/rpc/fms_save_received_items', { token: jwt, body: { p_plan_id: planId, p_recipient_id: recipientId, p_expected_revision: expectedRevision, p_items: [] } });
    if (generation !== current) throw Error('다시 로그인해 주세요.');
    if (!reply || reply.revision !== expectedRevision + 1) throw Error('저장 결과를 확인하지 못했습니다. 다시 불러와 확인해 주세요.');
  }
  async function deleteReceivedItems(planId: string, recipientId: string, expectedRevision: number): Promise<void> {
    const jwt = await token(), current = generation;
    const reply = await request('/rest/v1/rpc/fms_delete_received_items', { token: jwt, body: { p_plan_id: planId, p_recipient_id: recipientId, p_expected_revision: expectedRevision } });
    if (generation !== current) throw Error('다시 로그인해 주세요.');
    if (reply?.deleted !== true) throw Error('삭제 결과를 확인하지 못했습니다. 이용자를 다시 선택해 확인해 주세요.');
  }
  // Only the plan, the person and nutrition per product go out; the server reads the rest itself.
  async function mealSuggestion(mode: 'preview' | 'suggest', planId: string, recipientId: string, nutrition: Record<string, Record<string, number>>): Promise<MealSuggestionReply> {
    const jwt = await token(), current = generation;
    const reply = await request('/functions/v1/meal-suggestion', { token: jwt, body: { mode, planId, recipientId, nutrition }, timeoutMs: mode === 'suggest' ? 120000 : 25000 });
    if (generation !== current) throw Error('다시 로그인해 주세요.');
    return readMealSuggestion(reply, mode);
  }
  async function loadDistributionPlans(): Promise<DistributionPlan[]> {
    const jwt = await token(), current = generation;
    const rows = await request('/rest/v1/rpc/fms_list_distribution_plans', { token: jwt, body: {} });
    if (generation !== current) throw Error('다시 로그인해 주세요.');
    return readPlans(rows);
  }
  // expectedRevision 0 creates the plan. Nothing here changes FMS stock or provisions.
  async function saveDistributionPlan(id: string, expectedRevision: number, date: string, items: PlanItem[]): Promise<{ revision: number; updatedAt: string }> {
    validatePlan(date, items);
    const snapshot = items.map(({ productId, name, unit, quantity, expiryDate, deadlineType }) => ({ productId, name, unit, quantity: quantity.trim(), expiryDate, deadlineType }));
    const jwt = await token(), current = generation;
    const reply = await request('/rest/v1/rpc/fms_save_distribution_plan', { token: jwt, body: {
      p_plan_id: id, p_expected_revision: expectedRevision, p_plan_date: date, p_items: snapshot,
    } });
    if (generation !== current) throw Error('다시 로그인해 주세요.');
    if (!reply || reply.revision !== expectedRevision + 1 || typeof reply.updated_at !== 'string') throw Error('저장 결과를 확인하지 못했습니다. 배분안 목록을 새로고침해 확인해 주세요.');
    return { revision: reply.revision, updatedAt: reply.updated_at };
  }
  async function deleteDistributionPlan(id: string, expectedRevision: number): Promise<void> {
    const jwt = await token(), current = generation;
    const reply = await request('/rest/v1/rpc/fms_delete_distribution_plan', { token: jwt, body: { p_plan_id: id, p_expected_revision: expectedRevision } });
    if (generation !== current) throw Error('다시 로그인해 주세요.');
    if (reply?.deleted !== id) throw Error('삭제 결과를 확인하지 못했습니다. 배분안 목록을 새로고침해 확인해 주세요.');
  }
  return { signIn, loadProducts, loadInventory, loadDistributionInventory, searchFoods, saveNutrition, deleteNutrition, setNutritionRegistrationMode, loadReceivedItems, saveReceivedItems, saveMealRequest, deleteReceivedItems, mealSuggestion, loadDistributionPlans, saveDistributionPlan, deleteDistributionPlan, clear };
}



