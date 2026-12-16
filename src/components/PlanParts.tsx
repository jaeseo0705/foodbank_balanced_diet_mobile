import { useState, type ReactNode } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { expiryLabel, MAX_PLAN_ITEMS, validPlanQuantity, type PlanCandidate, type PlanItem } from '../lib/distributionPlan';
import { colors, radius } from '../theme';
import { BackIcon } from './TaskIcons';

// Building blocks shared by the distribution plan and the received-items screens.
export const amount = (value: number) => value.toLocaleString('ko-KR', { maximumFractionDigits: 6 });
export function AddProducts({ candidates, items, stockReady, stockError, onRetry, onBack, onAdd }: {
  candidates: PlanCandidate[]; items: { productId: string }[]; stockReady: boolean; stockError: string; onRetry: () => void; onBack: () => void; onAdd: (items: PlanItem[]) => void;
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


export function Frame({ title, onBack, right, bottom, children, testID }: { title: string; onBack: () => void; right?: ReactNode; bottom: ReactNode; children: ReactNode; testID: string }) {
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
export function StockStatus({ error, onRetry }: { error: string; onRetry: () => void }) {
  return <View style={styles.status}>{error ? <>
    <Text testID="plan-stock-error" accessibilityRole="alert" style={styles.body}>{error}</Text>
    <Pressable testID="plan-stock-retry" accessibilityRole="button" onPress={onRetry} style={styles.more}><Text style={styles.link}>다시 시도</Text></Pressable>
  </> : <ActivityIndicator accessibilityLabel="물품 정보 불러오는 중" color={colors.primary} />}</View>;
}
export function Field({ label, half, children }: { label: string; half?: boolean; children: ReactNode }) { return <View style={[styles.field, half && styles.half]}><Text style={styles.body}>{label}</Text>{children}</View>; }
export function Input({ suffix, ...props }: TextInputProps & { suffix?: string }) {
  return <View style={styles.inputBox}><TextInput placeholderTextColor={colors.placeholder} {...props} style={styles.input} />{!!suffix && <Text style={styles.suffix}>{suffix}</Text>}</View>;
}
export function Quantity({ name, unit, ...props }: TextInputProps & { name: string; unit: string }) {
  return <View style={styles.quantity}><TextInput {...props} accessibilityLabel={`${name} 1인당 수량, ${unit}`} keyboardType="decimal-pad" maxLength={19} selectTextOnFocus style={styles.quantityInput} /><Text style={styles.unit}>{unit}</Text></View>;
}
export function Choice({ testID, checked, disabled, name, detail, note, status, late, onPress }: { testID: string; checked: boolean; disabled: boolean; name: string; detail: string; note: string; status: string; late: boolean; onPress: () => void }) {
  return <Pressable testID={testID} accessibilityRole="checkbox" accessibilityLabel={[name, detail, note, status].filter(Boolean).join(', ')} accessibilityState={{ checked, disabled }} disabled={disabled} onPress={onPress} style={styles.choicePress}>
    <View style={[styles.check, checked && styles.checked, disabled && styles.checkDisabled]}>{checked && <Text accessible={false} style={[styles.checkText, disabled && styles.muted]}>✓</Text>}</View>
    <View style={styles.itemText}>
      <Text style={[styles.name, disabled && styles.muted]}>{name}</Text>
      <Text style={[styles.body, disabled && styles.muted]}>{detail}</Text>
      <Text style={[styles.note, disabled && styles.muted]}>{note}{!!status && <Text style={[styles.statusText, late && styles.danger]}> · {status}</Text>}</Text>
    </View>
  </Pressable>;
}
export function Primary({ testID, label, disabled = false, onPress }: { testID: string; label: string; disabled?: boolean; onPress: () => void }) {
  return <Pressable testID={testID} accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={[styles.primary, disabled && styles.disabled]}><Text style={styles.primaryText}>{label}</Text></Pressable>;
}
export function Secondary({ testID, label, disabled = false, onPress }: { testID: string; label: string; disabled?: boolean; onPress: () => void }) {
  return <Pressable testID={testID} accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={[styles.secondary, disabled && styles.disabled]}><Text style={styles.secondaryText}>{label}</Text></Pressable>;
}


export const planStyles = StyleSheet.create({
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
  nutrientPart: { paddingLeft: 16, fontWeight: '400' }, nutrientName: { flex: 1, color: colors.text, fontSize: 16, fontWeight: '600' }, nutrientValue: { minWidth: 92, textAlign: 'right', color: colors.text, fontSize: 16 },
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
const styles = planStyles;
