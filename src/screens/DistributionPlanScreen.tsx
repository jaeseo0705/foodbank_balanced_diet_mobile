import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, BackHandler, FlatList, Keyboard, Pressable, ScrollView, Text, View } from 'react-native';
import { Dialog } from '../components/Dialog';
import { AddProducts, amount, Choice, Field, Frame, Input, planStyles as styles, Primary, Quantity, Secondary, StockStatus } from '../components/PlanParts';
import { useFmsCloud } from '../context/FmsCloudContext';
import type { DistributionStock } from '../lib/distribution.types';
import { expiryLabel, localToday, MAX_PLAN_ITEMS, newPlanId, nutrientAmount, planCandidates, planNutrition, priorityRows, productPriority, refreshItem, validatePlan, validDistributionDate, type DistributionPlan, type PlanItem } from '../lib/distributionPlan';
import { lastIncluded, parcelItem, readParcelOptions, recommendParcel, urgentCandidates } from '../lib/distributionRecommendation';
import { isPartOfAbove } from '../lib/nutritionReview';

const message = (reason: unknown) => reason instanceof Error ? reason.message : '처리하지 못했습니다. 다시 시도해 주세요.';
const signature = (date: string, items: PlanItem[]) => JSON.stringify([date, items.map(item => [item.productId, item.unit, item.quantity.trim()])]);
// Kept while the app is running, so it is not typed again for every plan.
let rememberedNearDays = '3';
type Conditions = { recipients: string; maxItems: string; nearDays: string; energy: string; protein: string; priority: string[] };

// Builds one plan. Stock is read for choosing products only; saving a plan never
// reserves stock or creates an FMS provision.
export function DistributionPlanScreen({ plan, plans, onClose }: { plan?: DistributionPlan; plans: DistributionPlan[]; onClose: (changed: boolean) => void }) {
  const client = useFmsCloud();
  const [view, setView] = useState<'bundle' | 'add' | 'conditions'>('bundle');
  const [date, setDate] = useState(plan?.date ?? localToday());
  const [items, setItems] = useState<PlanItem[]>(plan?.items ?? []);
  const [conditions, setConditions] = useState<Conditions>({ recipients: '', maxItems: '5', nearDays: rememberedNearDays, energy: '', protein: '', priority: [] });
  const [stock, setStock] = useState<DistributionStock>(), [stockError, setStockError] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [dialog, setDialog] = useState<'leave' | 'delete' | 'excluded' | 'replace'>();
  const id = useRef(plan?.id ?? newPlanId()), working = useRef(false), active = useRef(true), sequence = useRef(0);
  // The bundle as last recommended. Empty while a plan is composed by hand.
  const [recommended, setRecommended] = useState('');
  const [fewer, setFewer] = useState(false);
  const [baseline] = useState(() => signature(date, items));
  const dirty = plan ? signature(date, items) !== baseline : items.length > 0;

  const load = useCallback(async () => {
    const current = ++sequence.current;
    setStockError('');
    try { const next = await client.loadDistributionInventory(); if (active.current && current === sequence.current) setStock(next); }
    catch (reason) { if (active.current && current === sequence.current) setStockError(message(reason)); }
  }, [client]);
  useEffect(() => {
    active.current = true; void load();
    // Coming back to the app refreshes stock without touching what was composed.
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void load(); });
    return () => { active.current = false; subscription.remove(); };
  }, [load]);

  // An incomplete date is judged by today until it is a real date.
  const day = validDistributionDate(date) ? date : localToday();
  const live = day >= localToday();
  const candidates = useMemo(() => stock ? planCandidates(stock, day) : [], [stock, day]);
  const shown = useMemo(() => items.map(item => refreshItem(item, candidates, live)), [items, candidates, live]);
  const nutrition = useMemo(() => stock && items.length ? planNutrition(stock, items) : undefined, [stock, items]);

  const leave = useCallback(() => {
    if (working.current) return;
    if (view !== 'bundle') { setView('bundle'); return; }
    if (dirty) setDialog('leave'); else onClose(false);
  }, [view, dirty, onClose]);
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { leave(); return true; });
    return () => subscription.remove();
  }, [leave]);

  async function run(action: () => Promise<unknown>) {
    if (working.current) return;
    working.current = true; setBusy(true); setError(''); setDialog(undefined); Keyboard.dismiss();
    try { await action(); if (active.current) onClose(true); }
    catch (reason) { if (active.current) setError(message(reason)); }
    finally { working.current = false; if (active.current) setBusy(false); }
  }
  const save = () => run(async () => {
    validatePlan(date, items);
    if (date < localToday() && date !== plan?.date) throw Error('배분일은 오늘 이후의 날짜로 입력해 주세요.');
    const late = shown.filter(item => item.expired);
    if (late.length) throw Error(`배분일에 기한이 지난 물품이 있습니다. 빼고 저장해 주세요: ${late.map(item => item.name).join(', ')}`);
    await client.saveDistributionPlan(id.current, plan?.revision ?? 0, date, shown.map(({ expired: _, ...item }) => item));
  });
  const near = /^\d{1,3}$/.test(conditions.nearDays.trim()) ? Number(conditions.nearDays) : 3;
  const urgent = useMemo(() => recommended && live ? urgentCandidates(candidates, day, near) : [], [recommended, live, candidates, day, near]);
  const leftover = urgent.filter(row => !items.some(item => item.productId === row.product.id));
  const owners = useMemo(() => new Map(stock?.lots.map(lot => [lot.id, lot.productId])), [stock]);
  const prioritized = (productId: string) => conditions.priority.some(key => key === productPriority(productId) || owners.get(key) === productId);

  function recommend(replace = false) {
    if (!stock) return;
    setError('');
    try {
      if (!validDistributionDate(date) || date < localToday()) throw Error('배분일은 오늘 이후의 날짜로 입력해 주세요.');
      const options = readParcelOptions(conditions, day);
      if (!replace && items.length && signature('', items) !== recommended) { setDialog('replace'); return; }
      const next = recommendParcel(stock, options, lastIncluded(plans, day, id.current));
      if (!next.length) throw Error('추천할 물품이 없습니다. 재고를 확인해 주세요.');
      rememberedNearDays = String(options.nearDays);
      setItems(next); setRecommended(signature('', next)); setFewer(next.length < options.maxItems); setView('bundle');
    } catch (reason) { setError(message(reason)); }
  }
  // What staff add to a recommendation is a priority product: it stays when the
  // recommendation is made again with other conditions.
  function add(added: PlanItem[]) {
    const next = [...items, ...added];
    setItems(next); setError('');
    if (!recommended) return;
    if (signature('', items) === recommended) setRecommended(signature('', next));
    setConditions(value => ({ ...value, priority: [...value.priority, ...added.filter(item => !prioritized(item.productId)).map(item => productPriority(item.productId))] }));
  }
  function remove(productId: string) {
    const next = items.filter(row => row.productId !== productId);
    setItems(next); setError('');
    setConditions(value => ({ ...value, priority: value.priority.filter(key => key !== productPriority(productId) && owners.get(key) !== productId) }));
    if (!next.length) setRecommended('');
  }
  const change = (productId: string, quantity: string) => { setItems(rows => rows.map(row => row.productId === productId ? { ...row, quantity } : row)); setError(''); };

  if (view === 'add') return <AddProducts stockReady={!!stock} stockError={stockError} onRetry={() => { void load(); }} candidates={candidates} items={items} onBack={() => setView('bundle')}
    onAdd={added => { add(added); setView('bundle'); }} />;
  if (view === 'conditions') return <RecommendationConditions stock={stock} stockError={stockError} onRetry={() => { void load(); }} day={day} value={conditions} error={error} onChange={value => { setConditions(value); setError(''); }} onBack={() => { setError(''); setView('bundle'); }} onRecommend={() => recommend()}>
    {dialog === 'replace' && <Dialog testID="plan-replace-dialog" title="지금 꾸러미를 새 추천으로 바꿀까요?" onClose={() => setDialog(undefined)} actions={[
      { id: 'plan-replace-confirm', label: '바꾸기', primary: true, onPress: () => { setDialog(undefined); recommend(true); } },
      { id: 'plan-replace-cancel', label: '취소', onPress: () => setDialog(undefined) }]} />}
  </RecommendationConditions>;

  return <Frame title={plan ? '배분안' : '새 배분안'} onBack={leave} testID="plan-screen"
    right={plan && <Pressable testID="plan-delete" accessibilityRole="button" accessibilityLabel="배분안 삭제" disabled={busy} onPress={() => setDialog('delete')} style={[styles.headerButton, styles.right]}><Text style={[styles.link, styles.danger]}>삭제</Text></Pressable>}
    bottom={<Primary testID="plan-save" label={busy ? '저장 중…' : plan ? '저장' : '배분안 저장'} disabled={busy || !items.length || !dirty} onPress={() => { void save(); }} />}>
    <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets contentContainerStyle={styles.scroll}>
      <Field label="배분일"><Input testID="plan-date" accessibilityLabel="배분일, 연월일" placeholder="YYYY-MM-DD" editable={!busy} value={date} maxLength={10} autoCorrect={false} onChangeText={value => { setDate(value); setError(''); }} /></Field>
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>꾸러미</Text>
        {items.length > 0 && <Text style={styles.body}>{items.length}개 물품</Text>}
      </View>
      {!items.length ? <Text testID="plan-empty" style={styles.empty}>담은 물품이 없습니다.</Text> : <View style={styles.rows}>
        {shown.map(item => <View key={item.productId} testID={`plan-item-${item.productId}`} style={styles.itemRow}>
          <View style={styles.itemText}>
            <Text style={styles.name}>{item.name}</Text>
            <Text style={styles.note}>{expiryLabel(item.expiryDate, item.deadlineType)}</Text>
            {item.expired ? <Text style={styles.expired}>기한 경과</Text>
              : !!recommended && (prioritized(item.productId) ? <Text style={styles.tag}>우선 출고</Text> : urgent.some(row => row.product.id === item.productId) && <Text style={styles.tag}>기한 임박</Text>)}
          </View>
          <Quantity testID={`plan-quantity-${item.productId}`} name={item.name} unit={item.unit} value={item.quantity} editable={!busy} onChangeText={value => change(item.productId, value)} />
          <Pressable testID={`plan-remove-${item.productId}`} accessibilityRole="button" accessibilityLabel={`${item.name} 빼기`} disabled={busy} onPress={() => remove(item.productId)} style={styles.remove}><Text style={styles.link}>빼기</Text></Pressable>
        </View>)}
      </View>}
      <View style={styles.pair}>
        {(!items.length || !!recommended) && <Secondary testID="plan-recommend" label={items.length ? '추천 조건 변경' : '추천받기'} disabled={busy} onPress={() => { setError(''); setView('conditions'); }} />}
        <Secondary testID="plan-add" label="물품 추가" disabled={busy || items.length >= MAX_PLAN_ITEMS} onPress={() => setView('add')} />
      </View>
      {!!recommended && fewer && <Text testID="plan-fewer" style={styles.note}>같은 분류는 2개까지만 추천해 목표보다 적습니다.</Text>}
      {leftover.length > 0 && <View testID="plan-leftover">
        <View style={styles.section}><Text style={styles.sectionTitle}>남은 기한 임박 물품</Text><Text style={styles.body}>{leftover.length}개</Text></View>
        {leftover.map(row => <View key={row.product.id} style={styles.leftoverRow}>
          <View style={styles.itemText}><Text style={styles.name}>{row.product.name}</Text><Text style={styles.note}>{expiryLabel(row.expiryDate, row.deadlineType)}</Text></View>
          <Pressable testID={`plan-leftover-${row.product.id}`} accessibilityRole="button" accessibilityLabel={`${row.product.name} 우선 출고로 추가`} disabled={busy || items.length >= MAX_PLAN_ITEMS} onPress={() => add([parcelItem(row, Number(conditions.recipients) || 1, day)])} style={styles.remove}><Text style={styles.link}>우선 출고</Text></Pressable>
        </View>)}
      </View>}
      {!!error && <Text testID="plan-error" accessibilityRole="alert" style={styles.error}>{error}</Text>}
      {items.length > 0 && (nutrition ? <View testID="plan-nutrition">
        <View style={[styles.section, styles.nutritionHeading]}>
          <Text style={styles.sectionTitle}>1인당 영양량</Text>
          {nutrition.excluded.length > 0 && <Pressable testID="plan-excluded" accessibilityRole="button" onPress={() => setDialog('excluded')} style={styles.excludedLink}><Text style={styles.link}>제외된 물품 {nutrition.excluded.length}개 ›</Text></Pressable>}
        </View>
        {nutrition.rows.map((row, index, shown) => <View key={row.code} testID={`plan-nutrient-${row.code}`} style={styles.nutrient}>
          <Text testID={`plan-name-${row.code}`} style={[styles.nutrientName, isPartOfAbove(shown, index) && styles.nutrientPart]}>{row.name}</Text>
          <Text style={styles.note}>{row.excluded ? `${row.excluded}개 제외` : ''}</Text>
          <Text style={styles.nutrientValue}>{nutrientAmount(row.value, row.unit)}</Text>
        </View>)}
        {nutrition.estimated && <Text testID="plan-estimated" style={[styles.note, styles.estimated]}>유사 식품의 추정값 포함</Text>}
      </View> : <StockStatus error={stockError} onRetry={() => { void load(); }} />)}
    </ScrollView>
    {dialog === 'excluded' && nutrition && <Dialog testID="plan-excluded-dialog" title="합계에서 제외된 물품" onClose={() => setDialog(undefined)} actions={[{ id: 'plan-excluded-close', label: '닫기', onPress: () => setDialog(undefined) }]}>
      {nutrition.excluded.map(row => <View key={row.productId} style={styles.excludedRow}><Text style={styles.name}>{row.name}</Text><Text style={styles.body}>{row.reason}</Text></View>)}
    </Dialog>}
    {dialog === 'leave' && <Dialog testID="plan-leave-dialog" title="저장하지 않고 나갈까요?" onClose={() => setDialog(undefined)} actions={[
      { id: 'plan-leave-save', label: plan ? '저장' : '배분안 저장', primary: true, onPress: () => { void save(); } },
      { id: 'plan-leave-discard', label: '저장하지 않고 나가기', onPress: () => onClose(false) },
      { id: 'plan-leave-stay', label: '계속 작성', onPress: () => setDialog(undefined) }]} />}
    {dialog === 'delete' && plan && <Dialog testID="plan-delete-dialog" title="배분안을 삭제할까요?" onClose={() => setDialog(undefined)} actions={[
      { id: 'plan-delete-confirm', label: '삭제', danger: true, onPress: () => { void run(() => client.deleteDistributionPlan(plan.id, plan.revision)); } },
      { id: 'plan-delete-cancel', label: '취소', onPress: () => setDialog(undefined) }]}>
      <Text style={styles.body}>이 배분안으로 확인한 이용자의 받은 물품도 함께 삭제됩니다.</Text>
    </Dialog>}
  </Frame>;
}

function RecommendationConditions({ stock, stockError, onRetry, day, value, error, onChange, onBack, onRecommend, children }: {
  stock?: DistributionStock; stockError: string; onRetry: () => void; day: string; value: Conditions; error: string; onChange: (value: Conditions) => void; onBack: () => void; onRecommend: () => void; children?: ReactNode;
}) {
  const [more, setMore] = useState(false), [query, setQuery] = useState('');
  const all = useMemo(() => stock ? priorityRows(stock, day) : [], [stock, day]);
  const key = query.trim().toLocaleLowerCase();
  const rows = all.filter(({ product, location }) => !key || [product.name, product.barcode, location].some(text => text.toLocaleLowerCase().includes(key)));
  const isOn = (row: typeof all[number]) => !row.reason && (value.priority.includes(row.id) || value.priority.includes(productPriority(row.product.id)));
  const count = new Set(all.filter(isOn).map(row => row.product.id)).size;
  const set = (patch: Partial<Conditions>) => onChange({ ...value, ...patch });
  const header = <View style={styles.form}>
    <View style={styles.pair}>
      <Field half label="배분 인원"><Input testID="plan-recipients" accessibilityLabel="배분 인원" suffix="명" placeholder="인원 입력" keyboardType="number-pad" maxLength={6} value={value.recipients} onChangeText={recipients => set({ recipients })} /></Field>
      <Field half label="목표 품목 수"><Input testID="plan-max-items" accessibilityLabel="목표 품목 수" suffix="개" keyboardType="number-pad" maxLength={2} value={value.maxItems} onChangeText={maxItems => set({ maxItems })} /></Field>
    </View>
    <Pressable testID="plan-more" accessibilityRole="button" accessibilityState={{ expanded: more }} onPress={() => setMore(open => !open)} style={styles.more}><Text style={styles.link}>추천 조건 {more ? '접기' : '더 보기'}</Text></Pressable>
    {more && <>
      <Field label="기한 임박 기준"><Input testID="plan-near-days" accessibilityLabel="기한 임박 기준 일수" suffix="일" keyboardType="number-pad" maxLength={3} value={value.nearDays} onChangeText={nearDays => set({ nearDays })} /></Field>
      <Text style={styles.subheading}>1인당 영양 목표 (선택)</Text>
      <View style={styles.pair}>
        <Field half label="열량"><Input testID="plan-energy" accessibilityLabel="1인당 열량 목표, 선택" suffix="kcal" keyboardType="decimal-pad" maxLength={10} value={value.energy} onChangeText={energy => set({ energy })} /></Field>
        <Field half label="단백질"><Input testID="plan-protein" accessibilityLabel="1인당 단백질 목표, 선택" suffix="g" keyboardType="decimal-pad" maxLength={10} value={value.protein} onChangeText={protein => set({ protein })} /></Field>
      </View>
    </>}
    <View style={styles.section}><Text style={styles.sectionTitle}>우선 출고 물품 (선택)</Text>{count > 0 && <Text style={styles.body}>{count}개 선택</Text>}</View>
    <Input testID="plan-priority-query" accessibilityLabel="물품명, 바코드 또는 보관장소 검색" placeholder="물품명 · 바코드 · 보관장소 검색" value={query} onChangeText={setQuery} autoCorrect={false} />
  </View>;
  return <Frame title="추천 조건" onBack={onBack} testID="plan-conditions-screen" bottom={<>{!!error && <Text testID="plan-conditions-error" accessibilityRole="alert" style={styles.error}>{error}</Text>}<Primary testID="plan-recommend-run" label="꾸러미 추천" disabled={!stock} onPress={() => { Keyboard.dismiss(); onRecommend(); }} /></>}>
    <FlatList data={rows} keyExtractor={row => row.id} extraData={value.priority} ListHeaderComponent={header} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets
      ListEmptyComponent={stock ? <Text testID="plan-priority-empty" style={styles.empty}>{key ? '검색 결과가 없습니다.' : '현재 재고가 없습니다.'}</Text> : <StockStatus error={stockError} onRetry={onRetry} />}
      renderItem={({ item: row }) => {
        const on = isOn(row), { product, reason } = row;
        return <View style={styles.choice}><Choice testID={`plan-priority-${row.id}`} checked={on} disabled={!!reason} name={product.name}
          detail={row.quantity ? `${row.location || '장소 미지정'} · 재고 ${amount(row.quantity)} ${product.unit}` : '재고 없음'} note={expiryLabel(row.expiryDate, row.deadlineType)} status={reason} late={reason === '기한 경과'}
          onPress={() => set({ priority: on ? value.priority.filter(key => key !== row.id && key !== productPriority(product.id)) : [...value.priority, row.id] })} /></View>;
      }} />
    {children}
  </Frame>;
}
