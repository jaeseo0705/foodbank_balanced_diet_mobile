import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Keyboard, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Dialog } from '../components/Dialog';
import { AddProducts, Field, Frame, Input, planStyles as shared, Primary, Quantity, Secondary, StockStatus } from '../components/PlanParts';
import { useFmsCloud } from '../context/FmsCloudContext';
import type { DistributionStock } from '../lib/distribution.types';
import { planCandidates, planDay, type DistributionPlan } from '../lib/distributionPlan';
import type { PublicFood } from '../lib/publicFood';
import { actualSummary, estimateActual, itemsFromPlan, leftOut, MAX_ACTUAL, needsActual, referenceWeight, trimReceived, unnamedQuantity, validateActual, validateReceived, type ActualItem, type ReceivedItem, type ReceivedRecord, type Recipient } from '../lib/receivedItems';
import { colors, radius } from '../theme';
import { FoodSearchScreen } from './FoodSearchScreen';
import { MealSuggestionScreen } from './MealSuggestionScreen';
import { nutritionFor } from '../lib/mealSuggestion';

const message = (reason: unknown) => reason instanceof Error ? reason.message : '처리하지 못했습니다. 다시 시도해 주세요.';

// Staff check what this person really received. The plan only fills the first draft.
export function ReceivedItemsScreen({ plan, recipient, saved, onClose }: { plan: DistributionPlan; recipient: Recipient; saved?: ReceivedRecord; onClose: (changed: boolean) => void }) {
  const client = useFmsCloud();
  // A person only on the request list has no checked items yet: start from the plan.
  const confirmed = !!saved?.items.length;
  const [items, setItems] = useState<ReceivedItem[]>(() => confirmed ? saved!.items : itemsFromPlan(plan));
  const [view, setView] = useState<{ name: 'list' | 'add' | 'suggest' } | { name: 'actual'; productId: string }>({ name: 'list' });
  const [stock, setStock] = useState<DistributionStock>(), [stockError, setStockError] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [dialog, setDialog] = useState<'leave' | 'delete'>();
  const working = useRef(false), active = useRef(true);
  const [baseline] = useState(() => JSON.stringify(trimReceived(items)));
  const dirty = JSON.stringify(trimReceived(items)) !== baseline;
  const load = useCallback(async () => {
    setStockError('');
    try { const next = await client.loadDistributionInventory(); if (active.current) setStock(next); }
    catch (reason) { if (active.current) setStockError(message(reason)); }
  }, [client]);
  useEffect(() => { active.current = true; void load(); return () => { active.current = false; }; }, [load]);
  const candidates = useMemo(() => stock ? planCandidates(stock, plan.date) : [], [stock, plan.date]);
  const products = useMemo(() => new Map(stock?.products.map(product => [product.id, product])), [stock]);
  const removed = leftOut(plan, items);
  const nutrition = useMemo(() => nutritionFor(items, products), [items, products]);
  const leave = useCallback(() => {
    if (working.current) return;
    if (dirty) setDialog('leave'); else onClose(false);
  }, [dirty, onClose]);
  useEffect(() => {
    if (view.name === 'actual' || view.name === 'suggest') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { if (view.name === 'add') setView({ name: 'list' }); else leave(); return true; });
    return () => subscription.remove();
  }, [view, leave]);
  async function run(action: () => Promise<unknown>) {
    if (working.current) return;
    working.current = true; setBusy(true); setError(''); setDialog(undefined); Keyboard.dismiss();
    try { await action(); if (active.current) onClose(true); }
    catch (reason) { if (active.current) setError(message(reason)); }
    finally { working.current = false; if (active.current) setBusy(false); }
  }
  const save = () => run(async () => { validateReceived(items); await client.saveReceivedItems(plan.id, recipient.id, saved?.revision ?? 0, items); });
  const change = (productId: string, patch: Partial<ReceivedItem>) => { setItems(rows => rows.map(row => row.productId === productId ? { ...row, ...patch } : row)); setError(''); };

  if (view.name === 'add') return <AddProducts stockReady={!!stock} stockError={stockError} onRetry={() => { void load(); }} candidates={candidates} items={items} onBack={() => setView({ name: 'list' })}
    onAdd={added => { setItems(rows => [...rows, ...added.map(({ productId, name, unit, quantity }) => ({ productId, name, unit, quantity, actual: [] }))]); setError(''); setView({ name: 'list' }); }} />;
  if (view.name === 'suggest') return <MealSuggestionScreen plan={plan} recipient={recipient} nutrition={nutrition} onBack={() => setView({ name: 'list' })} />;
  const open = view.name === 'actual' ? items.find(item => item.productId === view.productId) : undefined;
  if (open) return <ActualItems item={open} recipient={recipient} onBack={() => setView({ name: 'list' })} onSave={actual => { change(open.productId, { actual }); setView({ name: 'list' }); }} />;

  return <Frame title="받은 물품 확인" onBack={leave} testID="received-screen"
    right={confirmed && <Pressable testID="received-delete" accessibilityRole="button" accessibilityLabel="받은 물품 확인 삭제" disabled={busy} onPress={() => setDialog('delete')} style={[shared.headerButton, shared.right]}><Text style={[shared.link, shared.danger]}>삭제</Text></Pressable>}
    bottom={<>{!!error && <Text testID="received-error" accessibilityRole="alert" style={shared.error}>{error}</Text>}{confirmed && !dirty
      // Checked and saved: the next step is the meal suggestion.
      ? <Primary testID="received-suggest" label={stock ? '식단 추천 받기' : '물품 정보 불러오는 중…'} disabled={busy || !stock} onPress={() => setView({ name: 'suggest' })} />
      : <Primary testID="received-confirm" label={busy ? '저장 중…' : '확인 완료'} disabled={busy || !items.length} onPress={() => { void save(); }} />}</>}>
    <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets contentContainerStyle={shared.scroll}>
      <View><Text style={styles.person}>{recipient.name}</Text><Text style={shared.body}>{planDay(plan.date)} 배분안</Text></View>
      <View style={shared.section}><Text style={shared.sectionTitle}>받은 물품</Text><Text style={shared.body}>{items.length}개</Text></View>
      <View style={shared.rows}>
        {items.map(item => <View key={item.productId} testID={`received-item-${item.productId}`} style={styles.item}>
          <View style={styles.line}>
            <Text style={[shared.name, shared.itemText]}>{item.name}</Text>
            <Quantity testID={`received-quantity-${item.productId}`} name={item.name} unit={item.unit} value={item.quantity} editable={!busy} onChangeText={quantity => change(item.productId, { quantity })} />
            <Pressable testID={`received-remove-${item.productId}`} accessibilityRole="button" accessibilityLabel={`${item.name} 빼기`} disabled={busy} onPress={() => { setItems(rows => rows.filter(row => row.productId !== item.productId)); setError(''); }} style={shared.remove}><Text style={shared.link}>빼기</Text></Pressable>
          </View>
          {item.actual.length > 0 && <Text testID={`received-actual-${item.productId}`} style={shared.body}>{actualSummary(item)}</Text>}
          {(item.actual.length > 0 || needsActual(products.get(item.productId))) && <Pressable testID={`received-detail-${item.productId}`} accessibilityRole="button" accessibilityLabel={`${item.name}, 실제 받은 물품 ${item.actual.length ? '수정' : '입력'}`} disabled={busy} onPress={() => setView({ name: 'actual', productId: item.productId })} style={styles.detail}><Text style={shared.link}>{item.actual.length ? '수정' : '실제 받은 물품 입력'}</Text></Pressable>}
        </View>)}
      </View>
      {!!stockError && <StockStatus error={stockError} onRetry={() => { void load(); }} />}
      <View style={shared.pair}><Secondary testID="received-add" label="물품 추가" disabled={busy || items.length >= 50} onPress={() => setView({ name: 'add' })} /></View>
      {removed.length > 0 && <View testID="received-removed">
        <View style={shared.section}><Text style={shared.sectionTitle}>뺀 물품</Text><Text style={shared.body}>{removed.length}개</Text></View>
        {removed.map(item => <View key={item.productId} style={shared.leftoverRow}>
          <Text style={[shared.name, shared.itemText, shared.muted]}>{item.name}</Text>
          <Pressable testID={`received-restore-${item.productId}`} accessibilityRole="button" accessibilityLabel={`${item.name} 다시 넣기`} disabled={busy} onPress={() => { setItems(rows => [...rows, item]); setError(''); }} style={shared.remove}><Text style={shared.link}>다시 넣기</Text></Pressable>
        </View>)}
      </View>}
    </ScrollView>
    {dialog === 'leave' && <Dialog testID="received-leave-dialog" title="저장하지 않고 나갈까요?" onClose={() => setDialog(undefined)} actions={[
      { id: 'received-leave-save', label: '확인 완료', primary: true, onPress: () => { void save(); } },
      { id: 'received-leave-discard', label: '저장하지 않고 나가기', onPress: () => onClose(false) },
      { id: 'received-leave-stay', label: '계속 작성', onPress: () => setDialog(undefined) }]} />}
    {dialog === 'delete' && saved && <Dialog testID="received-delete-dialog" title="확인한 받은 물품을 지울까요?" onClose={() => setDialog(undefined)} actions={[
      { id: 'received-delete-confirm', label: '삭제', danger: true, onPress: () => { void run(() => client.saveMealRequest(plan.id, recipient.id, saved.revision)); } },
      { id: 'received-delete-cancel', label: '취소', onPress: () => setDialog(undefined) }]} />}
  </Frame>;
}

function ActualItems({ item, recipient, onBack, onSave }: { item: ReceivedItem; recipient: Recipient; onBack: () => void; onSave: (actual: ActualItem[]) => void }) {
  const next = useRef(0);
  const blank = (quantity: string): ActualItem => ({ id: `${Date.now().toString(36)}-${next.current++}`, name: '', quantity, weightG: '', reference: null });
  const [rows, setRows] = useState<ActualItem[]>(() => item.actual.length ? item.actual : [blank(item.quantity)]);
  const [search, setSearch] = useState<string>(), [error, setError] = useState('');
  useEffect(() => {
    if (search) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { onBack(); return true; });
    return () => subscription.remove();
  }, [search, onBack]);
  const change = (id: string, patch: Partial<ActualItem>) => { setRows(previous => previous.map(row => row.id === id ? { ...row, ...patch } : row)); setError(''); };
  function choose(id: string, reference: PublicFood) {
    const row = rows.find(value => value.id === id);
    change(id, { reference, weightG: referenceWeight(item.unit, reference), ...(row?.name.trim() ? {} : { name: reference.name.slice(0, 100) }) });
    setSearch(undefined);
  }
  function save() {
    // A row left completely empty means "not identified"; it stays part of the product.
    const actual = rows.filter(row => row.name.trim() || row.reference);
    try { validateActual(item, actual); } catch (reason) { setError(message(reason)); return; }
    onSave(actual);
  }
  if (search) return <FoodSearchScreen onBack={() => setSearch(undefined)} onSelectFood={food => choose(search, food)} />;
  const rest = unnamedQuantity(item.quantity, rows);
  return <Frame title="실제 받은 물품" onBack={onBack} testID="actual-screen"
    bottom={<>{!!error && <Text testID="actual-error" accessibilityRole="alert" style={shared.error}>{error}</Text>}<Primary testID="actual-save" label="적용" onPress={save} /></>}>
    <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets contentContainerStyle={shared.scroll}>
      <View><Text style={styles.person}>{item.name} {item.quantity}{item.unit}</Text><Text style={shared.body}>{recipient.name}</Text></View>
      {rows.map((row, index) => {
        const energy = estimateActual(row)?.required.find(value => value.code === 'A001')?.value;
        return <View key={row.id} testID={`actual-row-${index}`} style={styles.card}>
          <View style={shared.pair}>
            <Field half label="물품명"><Input testID={`actual-name-${index}`} accessibilityLabel={`실제 받은 물품 ${index + 1} 이름`} value={row.name} maxLength={100} autoCorrect={false} onChangeText={name => change(row.id, { name })} /></Field>
            <Field half label="수량"><Input testID={`actual-quantity-${index}`} accessibilityLabel={`실제 받은 물품 ${index + 1} 수량`} suffix={item.unit} keyboardType="decimal-pad" maxLength={19} value={row.quantity} onChangeText={quantity => change(row.id, { quantity })} /></Field>
          </View>
          <View style={styles.reference}>
            <View style={shared.itemText}><Text style={shared.note}>영양정보 (선택)</Text><Text testID={`actual-reference-${index}`} style={styles.referenceName}>{row.reference ? row.reference.name : '없음'}</Text></View>
            <Pressable testID={`actual-search-${index}`} accessibilityRole="button" accessibilityLabel={`실제 받은 물품 ${index + 1} 유사 식품 ${row.reference ? '변경' : '찾기'}`} onPress={() => { setError(''); setSearch(row.id); }} style={shared.remove}><Text style={shared.link}>{row.reference ? '변경' : '유사 식품 찾기'}</Text></Pressable>
          </View>
          {!!row.reference && <Field label={`1${item.unit}의 중량`}><Input testID={`actual-weight-${index}`} accessibilityLabel={`실제 받은 물품 ${index + 1}, 1${item.unit}의 중량`} suffix="g" placeholder="모르면 비워 두세요" keyboardType="decimal-pad" maxLength={19} value={row.weightG} onChangeText={weightG => change(row.id, { weightG })} /></Field>}
          {energy !== undefined && <Text testID={`actual-energy-${index}`} style={shared.note}>추정 열량 {Math.round(Number(energy)).toLocaleString('ko-KR')} kcal</Text>}
          <Pressable testID={`actual-remove-${index}`} accessibilityRole="button" accessibilityLabel={`실제 받은 물품 ${index + 1} 빼기`} onPress={() => { setRows(previous => previous.filter(value => value.id !== row.id)); setError(''); }} style={styles.removeRow}><Text style={shared.link}>빼기</Text></Pressable>
        </View>;
      })}
      <View style={shared.pair}><Secondary testID="actual-add" label="물품 더 입력" disabled={rows.length >= MAX_ACTUAL} onPress={() => setRows(previous => [...previous, blank(rest && rest !== '0' ? rest : '')])} /></View>
    </ScrollView>
  </Frame>;
}
const styles = StyleSheet.create({
  person: { color: colors.text, fontSize: 18, lineHeight: 26, fontWeight: '700' },
  item: { borderBottomWidth: 1, borderColor: colors.divider, paddingVertical: 10 }, line: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 46 },
  detail: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  card: { borderWidth: 1, borderColor: colors.cardBorder, borderRadius: radius.card, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 4, gap: 10 },
  reference: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, minHeight: 50, borderTopWidth: 1, borderColor: colors.divider, paddingTop: 6 },
  referenceName: { color: colors.text, fontSize: 16, lineHeight: 24, fontWeight: '600' }, removeRow: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-end' },
});
