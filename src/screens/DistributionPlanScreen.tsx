import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, AppState, BackHandler, FlatList, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Dialog } from '../components/Dialog';
import { BackIcon } from '../components/TaskIcons';
import { useFmsCloud } from '../context/FmsCloudContext';
import type { DistributionStock } from '../lib/distribution.types';
import { expiryLabel, MAX_PLAN_ITEMS, newPlanId, nutrientAmount, planCandidates, planNutrition, priorityRows, productPriority, refreshItem, validatePlan, validDistributionDate, validPlanQuantity, type DistributionPlan, type PlanCandidate, type PlanItem } from '../lib/distributionPlan';
import { lastIncluded, parcelItem, readParcelOptions, recommendParcel, urgentCandidates } from '../lib/distributionRecommendation';
import { colors, radius } from '../theme';

const today = () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`; };
const amount = (value: number) => value.toLocaleString('ko-KR', { maximumFractionDigits: 6 });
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
  const [date, setDate] = useState(plan?.date ?? today());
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
  const day = validDistributionDate(date) ? date : today();
  const live = day >= today();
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
    if (date < today() && date !== plan?.date) throw Error('배분일은 오늘 이후의 날짜로 입력해 주세요.');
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
      if (!validDistributionDate(date) || date < today()) throw Error('배분일은 오늘 이후의 날짜로 입력해 주세요.');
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
          <Pressable testID={`plan-leftover-${row.product.id}`} accessibilityRole="button" accessibilityLabel={`${row.product.name} 우선 출고로 추가`} disabled={busy || items.length >= MAX_PLAN_ITEMS} onPress={() => add([parcelItem(row, Number(conditions.recipients) || 1)])} style={styles.remove}><Text style={styles.link}>우선 출고</Text></Pressable>
        </View>)}
      </View>}
      {!!error && <Text testID="plan-error" accessibilityRole="alert" style={styles.error}>{error}</Text>}
      {items.length > 0 && (nutrition ? <View testID="plan-nutrition">
        <View style={[styles.section, styles.nutritionHeading]}>
          <Text style={styles.sectionTitle}>1인당 영양량</Text>
          {nutrition.excluded.length > 0 && <Pressable testID="plan-excluded" accessibilityRole="button" onPress={() => setDialog('excluded')} style={styles.excludedLink}><Text style={styles.link}>제외된 물품 {nutrition.excluded.length}개 ›</Text></Pressable>}
        </View>
        {nutrition.rows.map(row => <View key={row.code} testID={`plan-nutrient-${row.code}`} style={styles.nutrient}>
          <Text style={styles.nutrientName}>{row.name}</Text>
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
      { id: 'plan-delete-cancel', label: '취소', onPress: () => setDialog(undefined) }]} />}
  </Frame>;
}

function AddProducts({ candidates, items, stockReady, stockError, onRetry, onBack, onAdd }: {
  candidates: PlanCandidate[]; items: PlanItem[]; stockReady: boolean; stockError: string; onRetry: () => void; onBack: () => void; onAdd: (items: PlanItem[]) => void;
}) {
  const [query, setQuery] = useState(''), [chosen, setChosen] = useState<Record<string, string>>({}), [error, setError] = useState('');
  const key = query.trim().toLocaleLowerCase(), included = new Set(items.map(item => item.productId));
  const rows = candidates.filter(({ product, locations }) => !key || [product.name, product.barcode, ...locations].some(value => value.toLocaleLowerCase().includes(key)));
  // A refresh may have made a chosen product unavailable; only selectable ones are added.
  const selected = candidates.filter(row => chosen[row.product.id] !== undefined && !row.reason && !included.has(row.product.id));
  function add() {
    const wrong = selected.find(row => !validPlanQuantity(chosen[row.product.id]));
    if (wrong) { setError(`${wrong.product.name}의 1인당 수량을 확인해 주세요.`); return; }
    if (items.length + selected.length > MAX_PLAN_ITEMS) { setError(`꾸러미에는 물품을 ${MAX_PLAN_ITEMS}개까지 담을 수 있습니다.`); return; }
    onAdd(selected.map(row => ({ productId: row.product.id, name: row.product.name, unit: row.product.unit, quantity: chosen[row.product.id].trim(), expiryDate: row.expiryDate, deadlineType: row.deadlineType })));
  }
  return <Frame title="물품 추가" onBack={onBack} testID="plan-add-screen"
    bottom={<>{!!error && <Text testID="plan-add-error" accessibilityRole="alert" style={styles.error}>{error}</Text>}<Primary testID="plan-add-confirm" label={selected.length ? `${selected.length}개 물품 담기` : '물품 담기'} disabled={!selected.length} onPress={add} /></>}>
    <Input testID="plan-add-query" accessibilityLabel="물품명, 바코드 또는 보관장소 검색" placeholder="물품명 · 바코드 · 보관장소 검색" value={query} onChangeText={setQuery} autoCorrect={false} />
    {!stockReady ? <StockStatus error={stockError} onRetry={onRetry} /> : <FlatList data={rows} keyExtractor={row => row.product.id} extraData={chosen} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets
      ListEmptyComponent={<Text testID="plan-add-empty" style={styles.empty}>{key ? '검색 결과가 없습니다.' : '등록된 물품이 없습니다.'}</Text>}
      renderItem={({ item: row }) => {
        const productId = row.product.id, already = included.has(productId), on = !already && !row.reason && chosen[productId] !== undefined;
        return <View style={styles.choice}>
          <Choice testID={`plan-choose-${productId}`} checked={on || already} disabled={already || !!row.reason} name={row.product.name}
            detail={row.quantity ? `재고 ${amount(row.quantity)} ${row.product.unit}` : '재고 없음'}
            note={[row.locations[0] ? `${row.locations[0]}${row.locations.length > 1 ? ` 외 ${row.locations.length - 1}곳` : ''}` : '', expiryLabel(row.expiryDate, row.deadlineType)].filter(Boolean).join(' · ')}
            status={already ? '담음' : row.reason} late={row.expired && !already}
            onPress={() => { setError(''); setChosen(previous => { const next = { ...previous }; if (next[productId] === undefined) next[productId] = '1'; else delete next[productId]; return next; }); }} />
          {on && <View style={styles.choiceQuantity}><Text style={styles.body}>1인당 수량</Text>
            <Quantity testID={`plan-choose-quantity-${productId}`} name={row.product.name} unit={row.product.unit} value={chosen[productId]} onChangeText={value => { setError(''); setChosen(previous => ({ ...previous, [productId]: value })); }} /></View>}
        </View>;
      }} />}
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

function Frame({ title, onBack, right, bottom, children, testID }: { title: string; onBack: () => void; right?: ReactNode; bottom: ReactNode; children: ReactNode; testID: string }) {
  return <SafeAreaView testID="section-screen" style={styles.screen}><View testID={testID} style={styles.content}>
    <View style={styles.header}>
      <Pressable testID="back-button" accessibilityRole="button" accessibilityLabel="뒤로" onPress={onBack} style={styles.headerButton}><BackIcon /></Pressable>
      <Text accessibilityRole="header" style={styles.title}>{title}</Text>
      {right || <View style={styles.headerButton} />}
    </View>
    <View style={styles.main}>{children}</View>
    <View style={styles.bottom}>{bottom}</View>
  </View></SafeAreaView>;
}
function StockStatus({ error, onRetry }: { error: string; onRetry: () => void }) {
  return <View style={styles.status}>{error ? <>
    <Text testID="plan-stock-error" accessibilityRole="alert" style={styles.body}>{error}</Text>
    <Pressable testID="plan-stock-retry" accessibilityRole="button" onPress={onRetry} style={styles.more}><Text style={styles.link}>다시 시도</Text></Pressable>
  </> : <ActivityIndicator accessibilityLabel="물품 정보 불러오는 중" color={colors.primary} />}</View>;
}
function Field({ label, half, children }: { label: string; half?: boolean; children: ReactNode }) { return <View style={[styles.field, half && styles.half]}><Text style={styles.body}>{label}</Text>{children}</View>; }
function Input({ suffix, ...props }: TextInputProps & { suffix?: string }) {
  return <View style={styles.inputBox}><TextInput placeholderTextColor={colors.placeholder} {...props} style={styles.input} />{!!suffix && <Text style={styles.suffix}>{suffix}</Text>}</View>;
}
function Quantity({ name, unit, ...props }: TextInputProps & { name: string; unit: string }) {
  return <View style={styles.quantity}><TextInput {...props} accessibilityLabel={`${name} 1인당 수량, ${unit}`} keyboardType="decimal-pad" maxLength={19} selectTextOnFocus style={styles.quantityInput} /><Text style={styles.unit}>{unit}</Text></View>;
}
function Choice({ testID, checked, disabled, name, detail, note, status, late, onPress }: { testID: string; checked: boolean; disabled: boolean; name: string; detail: string; note: string; status: string; late: boolean; onPress: () => void }) {
  return <Pressable testID={testID} accessibilityRole="checkbox" accessibilityLabel={[name, detail, note, status].filter(Boolean).join(', ')} accessibilityState={{ checked, disabled }} disabled={disabled} onPress={onPress} style={styles.choicePress}>
    <View style={[styles.check, checked && styles.checked, disabled && styles.checkDisabled]}>{checked && <Text accessible={false} style={[styles.checkText, disabled && styles.muted]}>✓</Text>}</View>
    <View style={styles.itemText}>
      <Text style={[styles.name, disabled && styles.muted]}>{name}</Text>
      <Text style={[styles.body, disabled && styles.muted]}>{detail}</Text>
      <Text style={[styles.note, disabled && styles.muted]}>{note}{!!status && <Text style={[styles.statusText, late && styles.danger]}> · {status}</Text>}</Text>
    </View>
  </Pressable>;
}
function Primary({ testID, label, disabled = false, onPress }: { testID: string; label: string; disabled?: boolean; onPress: () => void }) {
  return <Pressable testID={testID} accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={[styles.primary, disabled && styles.disabled]}><Text style={styles.primaryText}>{label}</Text></Pressable>;
}
function Secondary({ testID, label, disabled = false, onPress }: { testID: string; label: string; disabled?: boolean; onPress: () => void }) {
  return <Pressable testID={testID} accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={[styles.secondary, disabled && styles.disabled]}><Text style={styles.secondaryText}>{label}</Text></Pressable>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { flex: 1, width: '100%', maxWidth: 500, alignSelf: 'center', paddingHorizontal: 24 },
  header: { flexDirection: 'row', alignItems: 'center', paddingTop: 16, paddingBottom: 12 },
  headerButton: { minWidth: 64, minHeight: 48, justifyContent: 'center' }, right: { alignItems: 'flex-end' },
  title: { flex: 1, textAlign: 'center', fontSize: 23, fontWeight: '700', color: colors.text },
  main: { flex: 1 }, scroll: { gap: 16, paddingBottom: 24 }, form: { gap: 16 },
  body: { color: colors.body, fontSize: 15, lineHeight: 23 }, note: { color: colors.body, fontSize: 14, lineHeight: 22 },
  link: { color: colors.primary, fontSize: 15, fontWeight: '600', lineHeight: 23 }, danger: { color: colors.danger },
  name: { color: colors.text, fontSize: 17, lineHeight: 25, fontWeight: '700' }, muted: { color: colors.placeholder },
  subheading: { color: colors.text, fontSize: 16, lineHeight: 24, fontWeight: '700' },
  section: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, borderTopWidth: 1.5, borderTopColor: colors.ink, paddingTop: 12 },
  sectionTitle: { color: colors.text, fontSize: 18, fontWeight: '700', lineHeight: 26 },
  empty: { color: colors.body, fontSize: 16, lineHeight: 24, textAlign: 'center', paddingVertical: 40 },
  field: { gap: 6 }, half: { flex: 1, minWidth: 0 }, pair: { flexDirection: 'row', gap: 12 },
  inputBox: { minHeight: 48, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.inputBorder, borderRadius: radius.control, paddingHorizontal: 12 },
  input: { flex: 1, minWidth: 0, minHeight: 46, padding: 0, color: colors.text, fontSize: 16 }, suffix: { color: colors.body, fontSize: 16, paddingLeft: 6 },
  rows: { marginTop: -8 }, itemRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 72, paddingVertical: 8, borderBottomWidth: 1, borderColor: colors.divider },
  itemText: { flex: 1, minWidth: 0 }, expired: { color: colors.danger, fontSize: 14, lineHeight: 22, fontWeight: '700' },
  quantity: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  quantityInput: { width: 72, minHeight: 46, borderWidth: 1, borderColor: colors.inputBorder, borderRadius: radius.control, paddingHorizontal: 10, paddingVertical: 0, textAlign: 'right', color: colors.text, fontSize: 17, fontWeight: '600' },
  unit: { minWidth: 20, maxWidth: 56, color: colors.text, fontSize: 16 },
  tag: { color: colors.accentText, fontSize: 14, lineHeight: 22, fontWeight: '700' }, leftoverRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 64, paddingVertical: 6, borderBottomWidth: 1, borderColor: colors.divider },
  remove: { minHeight: 44, justifyContent: 'center', paddingLeft: 4 }, more: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start', marginVertical: -6 },
  error: { color: colors.danger, fontSize: 15, lineHeight: 23 }, status: { paddingVertical: 24, gap: 12 },
  nutritionHeading: { alignItems: 'center', paddingTop: 8 }, excludedLink: { minHeight: 44, justifyContent: 'center' },
  nutrient: { minHeight: 42, flexDirection: 'row', alignItems: 'center', gap: 10, borderBottomWidth: 1, borderColor: colors.divider },
  nutrientName: { flex: 1, color: colors.text, fontSize: 16, fontWeight: '600' }, nutrientValue: { minWidth: 92, textAlign: 'right', color: colors.text, fontSize: 16 },
  estimated: { paddingTop: 8 }, excludedRow: { borderTopWidth: 1, borderColor: colors.divider, paddingVertical: 10 },
  choice: { borderBottomWidth: 1, borderColor: colors.divider, paddingVertical: 12 }, choicePress: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  choiceQuantity: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 8, paddingLeft: 36 },
  check: { width: 24, height: 24, borderRadius: 6, borderWidth: 1, borderColor: colors.inputBorder, alignItems: 'center', justifyContent: 'center' },
  checked: { backgroundColor: colors.primary, borderColor: colors.primary }, checkDisabled: { backgroundColor: '#F1F3F6', borderColor: colors.divider },
  checkText: { color: colors.background, fontWeight: '700' }, statusText: { fontWeight: '700' },
  bottom: { paddingVertical: 10, gap: 8, marginHorizontal: -24, paddingHorizontal: 24, borderTopWidth: 1, borderColor: colors.divider },
  primary: { minHeight: 52, backgroundColor: colors.primary, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center', padding: 12 },
  primaryText: { color: colors.background, fontSize: 17, fontWeight: '700' },
  secondary: { flex: 1, minHeight: 50, borderWidth: 1, borderColor: colors.primary, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center', padding: 10 },
  secondaryText: { color: colors.primary, fontSize: 16, fontWeight: '700' }, disabled: { opacity: 0.45 },
});
