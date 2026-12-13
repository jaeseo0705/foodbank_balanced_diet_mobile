import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BackIcon } from '../components/TaskIcons';
import { useFmsCloud } from '../context/FmsCloudContext';
import { estimateMixedPortion, summarizeMixedLine, validateMealRequest, type MealContext, type MealLine, type MealRequestDetails, type MixedPortion } from '../lib/mealRequest';
import type { NutritionValue } from '../lib/nutrition.types';
import { colors, radius } from '../theme';
import { FoodSearchScreen } from './FoodSearchScreen';

const emptyDetails = (): MealRequestDetails => ({ schemaVersion: 1, portions: [] });
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const kinds: { value: MixedPortion['kind']; label: string }[] = [
  { value: 'unknown', label: '잘 모르겠음' }, { value: 'plain', label: '담백한 빵' },
  { value: 'filled', label: '속이 있는 빵' }, { value: 'pastry', label: '페이스트리류' }, { value: 'rice_cake', label: '떡' },
];
const message = (reason: unknown) => reason instanceof Error ? reason.message : '처리하지 못했습니다. 다시 시도해 주세요.';
function summary(line: MealLine, portions: MixedPortion[]) {
  try { return summarizeMixedLine(line, portions); } catch { return null; }
}
function nutrientText(item: NutritionValue) {
  if (item.value === undefined) return item.state === 'trace' ? '미량' : '미확인';
  if (!['exact', 'explicit_zero', 'bounded'].includes(item.state)) return '미확인';
  const operator = item.state === 'bounded' ? ({ lt: '<', lte: '≤', gt: '>', gte: '≥' }[item.operator ?? 'lt']) : '';
  return `${operator}${item.value}${item.unit ? ` ${item.unit}` : ''}`;
}

// This screen records the actual mixed items for an opt-in meal request. It does
// not allocate stock, replace product nutrition, or claim that a meal was generated.
export function MealRequestScreen({ onBack }: { onBack: () => void }) {
  const client = useFmsCloud();
  const [contexts, setContexts] = useState<MealContext[]>([]);
  const [selected, setSelected] = useState<MealContext>();
  const [details, setDetails] = useState<MealRequestDetails>(emptyDetails);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(true), [saving, setSaving] = useState(false);
  const [error, setError] = useState(''), [saved, setSaved] = useState(false);
  const [referenceFor, setReferenceFor] = useState<string>();
  const sequence = useRef(0), active = useRef(true), savingRef = useRef(false), nextId = useRef(0);
  const baseline = useRef(JSON.stringify(emptyDetails()));
  const dirty = JSON.stringify(details) !== baseline.current;
  const load = useCallback(async () => {
    const current = ++sequence.current; setBusy(true); setError('');
    try { const rows = await client.loadMealContexts(); if (active.current && current === sequence.current) setContexts(rows); }
    catch (reason) { if (active.current && current === sequence.current) setError(message(reason)); }
    finally { if (active.current && current === sequence.current) setBusy(false); }
  }, [client]);
  useEffect(() => {
    active.current = true; void load();
    return () => { active.current = false; sequence.current++; };
  }, [load]);
  const leave = useCallback(() => {
    if (savingRef.current) return;
    if (selected) {
      const close = () => { setSelected(undefined); setDetails(emptyDetails()); setError(''); setSaved(false); };
      if (dirty) Alert.alert('저장하지 않은 내용', '물품 선택으로 돌아가면 입력한 내용이 사라집니다.', [
        { text: '계속 입력', style: 'cancel' }, { text: '돌아가기', style: 'destructive', onPress: close },
      ]);
      else close();
    } else onBack();
  }, [selected, dirty, onBack]);
  useEffect(() => {
    if (referenceFor) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { leave(); return true; });
    return () => sub.remove();
  }, [leave, referenceFor]);
  function select(context: MealContext) {
    const value = copy(context.request?.details ?? emptyDetails());
    baseline.current = JSON.stringify(value); setDetails(value); setSelected(context); setError(''); setSaved(false);
  }
  function change(id: string, patch: Partial<MixedPortion>) {
    if (savingRef.current) return;
    setDetails(current => ({ ...current, portions: current.portions.map(item => item.id === id ? { ...item, ...patch } : item) }));
    setSaved(false); setError('');
  }
  function add(line: MealLine) {
    if (savingRef.current || details.portions.length >= 100) return;
    const remaining = summary(line, details.portions)?.unidentified;
    if (!remaining || Number(remaining) <= 0) return;
    const quantity = Number(remaining) < 1 ? remaining : '1';
    const id = `portion-${Date.now().toString(36)}-${(++nextId.current).toString(36)}`;
    setDetails(current => ({ ...current, portions: [...current.portions, { id, lineKey: line.lineKey, quantity, name: '', kind: 'unknown', weightG: '', reference: null }] }));
    setSaved(false); setError('');
  }
  async function save() {
    if (!selected || savingRef.current) return;
    setError(''); setSaved(false);
    try { validateMealRequest(selected, details); } catch (reason) { setError(message(reason)); return; }
    savingRef.current = true; setSaving(true);
    const context = selected, value = copy(details), current = sequence.current;
    try {
      const reply = await client.saveMealRequest(context, value, context.request?.revision ?? 0);
      if (!active.current || current !== sequence.current) return;
      const updated: MealContext = { ...context, request: { revision: reply.revision, updatedAt: reply.updatedAt, details: value } };
      baseline.current = JSON.stringify(value); setSelected(updated);
      setContexts(previous => previous.map(row => row.provisionId === context.provisionId ? updated : row)); setSaved(true);
    } catch (reason) { if (active.current && current === sequence.current) setError(message(reason)); }
    finally { savingRef.current = false; if (active.current) setSaving(false); }
  }
  if (referenceFor) return <FoodSearchScreen onBack={() => setReferenceFor(undefined)} onSelectFood={food => {
    change(referenceFor, { reference: food }); setReferenceFor(undefined);
  }} />;

  const header = <View style={styles.header}>
    <Pressable testID="back-button" accessibilityRole="button" accessibilityLabel="뒤로" disabled={saving} onPress={leave} style={styles.headerButton}><BackIcon /></Pressable>
    <Text accessibilityRole="header" style={styles.title}>맞춤 식단</Text>
    {selected ? <View style={styles.headerButton} /> : <Pressable testID="meal-context-refresh" accessibilityRole="button" accessibilityLabel="제공 내역 새로고침" disabled={busy} onPress={() => { void load(); }} style={[styles.headerButton, styles.refresh]}><Text style={styles.link}>새로고침</Text></Pressable>}
  </View>;
  const status = error ? <Text testID="meal-request-error" accessibilityRole="alert" style={styles.body}>{error}</Text> : null;
  if (!selected) {
    const key = query.trim().toLocaleLowerCase();
    const rows = contexts.filter(row => `${row.recipientName} ${row.date}`.toLocaleLowerCase().includes(key));
    return <SafeAreaView testID="section-screen" style={styles.screen}>
      <View testID="meal-request-list" style={styles.content}>
        {header}
        <Text style={styles.body}>식단을 요청한 이용자의 제공 내역을 선택해 주세요. FMS에서 확정한 개인 제공 내역이 표시됩니다.</Text>
        <Text style={styles.note}>현재는 식단에 사용할 물품 정보를 저장하는 단계입니다. 식단 자동 구성 기능은 준비 중입니다.</Text>
        <TextInput placeholderTextColor={colors.placeholder} testID="meal-context-query" accessibilityLabel="이용자 또는 제공일 검색" placeholder="이용자 또는 제공일 검색" value={query} onChangeText={setQuery} autoCorrect={false} style={styles.input} />
        {busy ? <ActivityIndicator accessibilityLabel="제공 내역 불러오는 중" color={colors.primary} /> : error ? <View style={styles.notice}>{status}<Pressable testID="meal-context-retry" accessibilityRole="button" onPress={() => { void load(); }} style={styles.linkButton}><Text style={styles.link}>다시 시도</Text></Pressable></View> :
          <FlatList data={rows} keyExtractor={row => row.provisionId} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.list}
            ListEmptyComponent={<Text testID="meal-context-empty" style={styles.body}>{contexts.length ? '검색 결과가 없습니다.' : '확정된 개인 제공 내역이 없습니다. FMS에서 제공 내역을 확정한 뒤 새로고침해 주세요.'}</Text>}
            renderItem={({ item }) => <Pressable testID={`meal-context-${item.provisionId}`} accessibilityRole="button" accessibilityLabel={`${item.recipientName}, ${item.date}, 제공 내역 선택`} onPress={() => select(item)} style={styles.contextRow}>
              <Text style={styles.name}>{item.recipientName}</Text><Text style={styles.body}>{item.date} · {item.items.length}개 품목</Text>
              <Text style={styles.link}>{item.request ? '저장한 물품 정보 확인' : '식단에 사용할 물품 확인'}</Text>
            </Pressable>} />}
      </View>
    </SafeAreaView>;
  }
  return <SafeAreaView testID="section-screen" style={styles.screen}>
    <ScrollView testID="meal-request-detail" keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={styles.detail}>
      {header}
      <View style={styles.notice}><Text style={styles.name}>{selected.recipientName} · {selected.date}</Text><Text style={styles.body}>이 제공 내역으로 식단을 요청한 경우에만 정보를 보완해 주세요.</Text></View>
      {selected.request?.contextChanged && <Text testID="meal-context-changed" accessibilityRole="alert" style={styles.body}>제공 내역이나 물품 설정이 변경되어 다시 확인해야 합니다. 현재 내역을 기준으로 필요한 물품 정보를 입력해 주세요.</Text>}
      <Text style={styles.sectionTitle}>받은 물품</Text>
      {selected.items.map(line => {
        const portions = details.portions.filter(portion => portion.lineKey === line.lineKey);
        const totals = summary(line, details.portions);
        return <View testID={`meal-line-${line.lineKey}`} key={line.lineKey} style={styles.line}>
          <View style={styles.lineHeading}><Text style={styles.name}>{line.name}</Text><Text style={styles.body}>{line.quantity} {line.unit}</Text></View>
          {line.mixed && <>
            <Text style={styles.note}>종류와 이름은 몰라도 됩니다. 식단에 활용할 일부만 입력해도 됩니다.</Text>
            <Text testID={`meal-line-summary-${line.lineKey}`} style={styles.note}>{totals ? `입력한 수량 ${totals.identified} ${line.unit} · 나머지 ${totals.unidentified} ${line.unit}(종류 미확인)` : '입력한 수량을 확인해 주세요.'}</Text>
            {portions.map((portion, index) => <PortionEditor key={portion.id} portion={portion} unit={line.unit} number={index + 1} disabled={saving}
              onChange={patch => change(portion.id, patch)} onSearch={() => setReferenceFor(portion.id)} onRemove={() => {
                if (savingRef.current) return;
                setDetails(current => ({ ...current, portions: current.portions.filter(item => item.id !== portion.id) })); setSaved(false); setError('');
              }} />)}
            <Pressable testID={`meal-add-${line.lineKey}`} accessibilityRole="button" accessibilityLabel={`${line.name} 세부 물품 추가`} disabled={saving || !totals || Number(totals.unidentified) <= 0 || details.portions.length >= 100} onPress={() => add(line)} style={styles.linkButton}><Text style={styles.link}>＋ 세부 물품 추가</Text></Pressable>
          </>}
        </View>;
      })}
      <Text style={styles.note}>이름·중량·유사 식품을 확인하지 못한 항목은 영양정보 미확인으로 남습니다. 공공 DB를 연결한 값도 실제 제품의 확정값이 아닌 추정값입니다.</Text>
      {status}
      {saved && <Text testID="meal-request-saved" accessibilityRole="alert" style={styles.link}>식단에 사용할 물품 정보를 저장했습니다.</Text>}
      <Pressable testID="meal-request-save" accessibilityRole="button" accessibilityLabel="식단에 사용할 물품 정보 저장" disabled={saving} onPress={() => { void save(); }} style={[styles.primary, saving && styles.disabled]}><Text style={styles.primaryText}>{saving ? '저장 중…' : '식단에 사용할 물품 정보 저장'}</Text></Pressable>
      <Text style={styles.note}>물품 정보는 이번 식단 요청에만 저장됩니다. 식단 자동 구성 기능은 준비 중입니다.</Text>
    </ScrollView>
  </SafeAreaView>;
}

function PortionEditor({ portion, number, unit, disabled, onChange, onSearch, onRemove }: {
  portion: MixedPortion; number: number; unit: string; disabled: boolean;
  onChange: (patch: Partial<MixedPortion>) => void; onSearch: () => void; onRemove: () => void;
}) {
  let estimate: ReturnType<typeof estimateMixedPortion>;
  try { estimate = estimateMixedPortion(portion); } catch { estimate = { status: 'unknown', reason: '중량과 유사 식품을 확인해 주세요.' }; }
  return <View testID={`meal-portion-${portion.id}`} style={styles.portion}>
    <View style={styles.lineHeading}><Text style={styles.name}>세부 물품 {number}</Text><Pressable testID={`meal-remove-${portion.id}`} accessibilityRole="button" accessibilityLabel={`세부 물품 ${number} 삭제`} disabled={disabled} onPress={onRemove} style={styles.linkButton}><Text style={styles.link}>삭제</Text></Pressable></View>
    <TextInput placeholderTextColor={colors.placeholder} testID={`meal-name-${portion.id}`} accessibilityLabel={`세부 물품 ${number} 이름, 선택 입력`} placeholder="이름, 모르면 비워 두세요" value={portion.name} maxLength={100} editable={!disabled} onChangeText={name => onChange({ name })} style={styles.input} />
    <View style={styles.kinds}>{kinds.map(kind => <Pressable key={kind.value} testID={`meal-kind-${portion.id}-${kind.value}`} accessibilityRole="radio" accessibilityLabel={kind.label} accessibilityState={{ selected: portion.kind === kind.value, disabled }} disabled={disabled} onPress={() => onChange({ kind: kind.value })} style={[styles.kind, portion.kind === kind.value && styles.kindSelected]}><Text style={styles.kindText}>{kind.label}</Text></Pressable>)}</View>
    <Text style={styles.note}>대략적인 유형입니다. 선택만으로 영양값을 정하지 않습니다.</Text>
    <Text style={styles.body}>수량 ({unit})</Text>
    <TextInput testID={`meal-quantity-${portion.id}`} accessibilityLabel={`세부 물품 ${number} 수량, ${unit}`} value={portion.quantity} keyboardType="decimal-pad" editable={!disabled} maxLength={19} onChangeText={quantity => onChange({ quantity })} style={styles.input} />
    <Text style={styles.body}>위 수량 전체의 중량 (g, 선택)</Text>
    <TextInput placeholderTextColor={colors.placeholder} testID={`meal-weight-${portion.id}`} accessibilityLabel={`세부 물품 ${number} 전체 중량, 그램, 선택 입력`} placeholder="확인할 수 있을 때만 입력" value={portion.weightG} keyboardType="decimal-pad" editable={!disabled} maxLength={19} onChangeText={weightG => onChange({ weightG })} style={styles.input} />
    <Pressable testID={`meal-reference-${portion.id}`} accessibilityRole="button" accessibilityLabel={`세부 물품 ${number} 유사 식품 검색`} disabled={disabled} onPress={onSearch} style={styles.linkButton}><Text style={styles.link}>{portion.reference ? '유사 식품 변경' : '유사 식품 검색, 선택'}</Text></Pressable>
    {portion.reference && <View style={styles.notice}>
      <Text style={styles.body}>참고 식품: {portion.reference.name}</Text>
      <Text style={styles.note}>원자료 기준량: {portion.reference.basis || '미확인'}</Text>
      <Text style={styles.note}>{portion.reference.publisher} · {portion.reference.title} · {portion.reference.version}</Text>
      <Pressable testID={`meal-clear-reference-${portion.id}`} accessibilityRole="button" accessibilityLabel={`세부 물품 ${number} 참고 식품 해제`} disabled={disabled} onPress={() => onChange({ reference: null })} style={styles.linkButton}><Text style={styles.link}>연결 해제</Text></Pressable>
    </View>}
    {estimate.status === 'estimated' && estimate.nutrition ? <View testID={`meal-estimate-${portion.id}`} style={styles.notice}>
      <Text style={styles.link}>입력한 수량 전체의 추정 영양정보</Text>
      {estimate.nutrition.required.filter(item => ['A001', 'A002', 'A009'].includes(item.code ?? '')).map(item => <Text key={item.code} style={styles.body}>{item.name} {nutrientText(item)}</Text>)}
    </View> : <Text testID={`meal-unknown-${portion.id}`} style={styles.note}>영양정보 미확인{estimate.reason ? ` · ${estimate.reason}` : ''}</Text>}
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { flex: 1, width: '100%', maxWidth: 500, alignSelf: 'center', paddingHorizontal: 24, gap: 16 },
  detail: { width: '100%', maxWidth: 500, alignSelf: 'center', paddingHorizontal: 24, paddingBottom: 40, gap: 16 },
  header: { flexDirection: 'row', alignItems: 'center', paddingTop: 16 },
  headerButton: { minWidth: 64, minHeight: 48, justifyContent: 'center' },
  refresh: { alignItems: 'flex-end' },
  title: { flex: 1, textAlign: 'center', color: colors.text, fontSize: 23, fontWeight: '700' },
  body: { color: colors.body, fontSize: 15, lineHeight: 23 },
  note: { color: colors.body, fontSize: 14, lineHeight: 22 },
  name: { color: colors.text, fontSize: 17, fontWeight: '700', flexShrink: 1 },
  sectionTitle: { color: colors.text, fontSize: 19, fontWeight: '700', paddingTop: 12, marginTop: 4, borderTopWidth: 1.5, borderTopColor: colors.ink },
  link: { color: colors.primary, fontSize: 15, fontWeight: '600', lineHeight: 23 },
  linkButton: { minHeight: 44, justifyContent: 'center', paddingVertical: 8 },
  list: { gap: 12, paddingBottom: 32 },
  contextRow: { paddingVertical: 18, borderBottomWidth: 1, borderColor: colors.divider, gap: 8 },
  line: { paddingVertical: 16, gap: 12, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.cardBorder },
  lineHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  notice: { gap: 6 },
  portion: { gap: 10, paddingLeft: 14, borderLeftWidth: 2, borderColor: colors.cardBorder },
  input: { minHeight: 50, borderWidth: 1, borderColor: colors.inputBorder, borderRadius: radius.control, padding: 12, color: colors.text, fontSize: 16 },
  kinds: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  kind: { paddingHorizontal: 12, minHeight: 40, justifyContent: 'center', borderRadius: radius.control, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.inputBorder },
  kindSelected: { backgroundColor: colors.avatarBackground, borderWidth: 1.5, borderColor: colors.primary },
  kindText: { color: colors.text, fontSize: 14 },
  primary: { minHeight: 54, borderRadius: radius.control, padding: 14, backgroundColor: colors.primary, justifyContent: 'center', alignItems: 'center' },
  primaryText: { color: colors.background, fontSize: 16, fontWeight: '700' },
  disabled: { opacity: 0.6 },
});
