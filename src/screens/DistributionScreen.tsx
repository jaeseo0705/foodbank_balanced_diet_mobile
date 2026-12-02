import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, AppState, FlatList, Keyboard, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BackIcon } from '../components/TaskIcons';
import { useFmsCloud } from '../context/FmsCloudContext';
import { defaultDistributionQuantity, recommendDistribution, reviewDistribution } from '../lib/distributionRecommendation';
import type { DistributionLot, DistributionMetric, DistributionOptions, DistributionProduct, DistributionResult, DistributionStock } from '../lib/distribution.types';
import { colors } from '../theme';

const today = () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`; };
const number = (value: number) => value.toLocaleString('ko-KR', { maximumFractionDigits: 6 });
const reasonText = (value: unknown) => value instanceof Error ? value.message : '추천을 준비하지 못했습니다. 다시 시도해 주세요.';
const quantities = (value: DistributionResult) => Object.fromEntries(value.rows.map(row => [row.productId, String(row.perPersonQuantity)]));

function unavailable(lot: DistributionLot, product: DistributionProduct | undefined, day: string, includeUndated: boolean): string {
  if (!product) return '물품 정보 확인 필요';
  if (product.unsafe) return '위해상품';
  if (!product.enabled) return '사용 중지 물품';
  if (product.category === '생활용품') return '생활용품';
  if (!product.unit.trim()) return '기준단위 확인 필요';
  if (lot.quantity <= 0) return '남은 재고 없음';
  if (lot.expiryDate && /^\d{4}-\d{2}-\d{2}$/.test(day) && lot.expiryDate < day) return '배분일 전에 기한 경과';
  if (!lot.expiryDate && !includeUndated) return '기한 미등록 재고 제외 중';
  return '';
}

export function DistributionScreen({ onBack }: { onBack: () => void }) {
  const client = useFmsCloud();
  const [stock, setStock] = useState<DistributionStock>();
  const [busy, setBusy] = useState(true), [loadError, setLoadError] = useState(''), [error, setError] = useState('');
  const [recommending, setRecommending] = useState(false);
  const [notice, setNotice] = useState('');
  const [recipients, setRecipients] = useState(''), [day, setDay] = useState(today), [maxItems, setMaxItems] = useState('5');
  const [advanced, setAdvanced] = useState(false), [nearDays, setNearDays] = useState('7'), [includeUndated, setIncludeUndated] = useState(true);
  const [energyTarget, setEnergyTarget] = useState(''), [proteinTarget, setProteinTarget] = useState('');
  const [priority, setPriority] = useState<string[]>([]), [query, setQuery] = useState('');
  const [result, setResult] = useState<DistributionResult>(), [drafts, setDrafts] = useState<Record<string, string>>({});
  const [addDrafts, setAddDrafts] = useState<Record<string, string>>({});
  const sequence = useRef(0);
  const recommendationRequest = useRef<number | null>(null), active = useRef(true);
  const priorityRef = useRef(priority);
  priorityRef.current = priority;
  const list = useRef<FlatList<DistributionLot>>(null);
  const invalidate = () => { setResult(undefined); setDrafts({}); setAddDrafts({}); setError(''); setNotice(''); };
  const load = useCallback(async () => {
    const current = ++sequence.current;
    recommendationRequest.current = null; setRecommending(false);
    setBusy(true); setStock(undefined); setResult(undefined); setDrafts({}); setError(''); setLoadError('');
    try {
      const next = await client.loadDistributionInventory();
      if (current !== sequence.current) return;
      setStock(next);
      const previous = priorityRef.current;
      const valid = previous.filter(id => next.lots.some(lot => lot.id === id && lot.quantity > 0 && next.products.some(p => p.id === lot.productId && p.enabled && !p.unsafe && p.category !== '생활용품' && !!p.unit.trim())));
      setPriority(valid);
      if (valid.length !== previous.length) setNotice('재고나 물품 상태가 바뀌어 사용할 수 없는 우선 출고 선택을 해제했습니다. 다시 추천해 주세요.');
    } catch (reason) { if (current === sequence.current) setLoadError(reasonText(reason)); }
    finally { if (current === sequence.current) setBusy(false); }
  }, [client]);
  useEffect(() => {
    active.current = true;
    void load();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') { setNotice('최신 재고를 다시 확인했습니다. 조건을 확인한 뒤 추천해 주세요.'); void load(); }
    });
    return () => { active.current = false; sequence.current++; subscription.remove(); };
  }, [load]);

  function options(selected = priority): DistributionOptions {
    if (!/^\d+$/.test(recipients.trim()) || Number(recipients) < 1) throw Error('배분 인원을 1명 이상의 정수로 입력해 주세요.');
    if (day < today()) throw Error('배분일은 오늘 이후의 날짜로 선택해 주세요.');
    if (!/^\d+$/.test(maxItems.trim())) throw Error('목표 품목 수를 1~20개로 입력해 주세요.');
    if (!/^\d+$/.test(nearDays.trim())) throw Error('임박 기준을 0~365일로 입력해 주세요.');
    const optional = (value: string, label: string) => {
      if (!value.trim()) return undefined;
      if (!/^\d+(?:\.\d+)?$/.test(value.trim()) || !Number.isFinite(Number(value)) || Number(value) <= 0) throw Error(`${label}는 양수로 입력하거나 비워 두세요.`);
      return Number(value);
    };
    const energyKcal = optional(energyTarget, '열량 목표'), proteinG = optional(proteinTarget, '단백질 목표');
    return { recipients: Number(recipients), distributionDate: day, maxItems: Number(maxItems), nearExpiryDays: Number(nearDays),
      priorityLotIds: selected, includeUndated, targets: { energyKcal, proteinG } };
  }
  function accept(value: DistributionResult) { setResult(value); setDrafts(quantities(value)); setError(''); }
  async function recommend() {
    if (!stock || busy || recommendationRequest.current !== null) return;
    Keyboard.dismiss();
    let requested: DistributionOptions;
    try { requested = options(); } catch (reason) { setResult(undefined); setError(reasonText(reason)); return; }
    const current = ++sequence.current;
    recommendationRequest.current = current; setRecommending(true); setResult(undefined); setDrafts({}); setError(''); setNotice('');
    try {
      const newest = await client.loadDistributionInventory();
      if (current !== sequence.current) return;
      if (requested.distributionDate < today()) throw Error('배분일은 오늘 이후의 날짜로 선택해 주세요.');
      setStock(newest);
      // Keep the requested priority IDs for the engine to report unavailable
      // selections; never quietly omit a choice between reading and recommending.
      accept(recommendDistribution(newest, requested));
      list.current?.scrollToOffset({ offset: 0, animated: true });
    } catch (reason) { if (current === sequence.current) { setResult(undefined); setError(reasonText(reason)); } }
    finally {
      if (recommendationRequest.current === current) {
        recommendationRequest.current = null;
        if (active.current) setRecommending(false);
      }
    }
  }
  function applyEdits() {
    if (!stock || !result || busy || recommending) return;
    Keyboard.dismiss();
    try {
      const values = result.rows.map(row => {
        const raw = drafts[row.productId] ?? '';
        if (!/^\d+(?:\.\d{1,6})?$/.test(raw.trim())) throw Error(`${row.name}의 1인당 수량을 소수점 아래 6자리 이내로 입력해 주세요.`);
        return { productId: row.productId, perPersonQuantity: Number(raw) };
      });
      // Removing a chosen product also explicitly clears its priority selection.
      const removed = new Set(values.filter(value => value.perPersonQuantity === 0).map(value => value.productId));
      const nextPriority = priority.filter(id => !stock.lots.some(lot => lot.id === id && removed.has(lot.productId)));
      const next = reviewDistribution(stock, options(nextPriority), values);
      if (values.some(value => value.perPersonQuantity > 0 && !next.rows.some(row => row.productId === value.productId))) {
        setError(next.issues.join('\n') || '입력한 수량으로 구성할 수 없는 물품이 있습니다. 수량을 확인해 주세요.');
        return;
      }
      setPriority(nextPriority); accept(next);
    } catch (reason) { setError(reasonText(reason)); }
  }
  function removeProduct(id: string) {
    if (!stock || !result || busy || recommending) return;
    try {
      const nextPriority = priority.filter(key => !stock.lots.some(lot => lot.id === key && lot.productId === id));
      const next = reviewDistribution(stock, options(nextPriority), result.rows.filter(row => row.productId !== id).map(row => ({ productId: row.productId, perPersonQuantity: row.perPersonQuantity })));
      setPriority(nextPriority); accept(next);
    } catch (reason) { setError(reasonText(reason)); }
  }
  function addProduct(product: DistributionProduct) {
    if (!stock || !result || result.rows.some(row => row.productId === product.id) || busy || recommending) return;
    try {
      const raw = (addDrafts[product.id] ?? '').trim(), requested = options();
      if (raw && (!/^\d+(?:\.\d{1,6})?$/.test(raw) || Number(raw) <= 0)) throw Error(`${product.name}의 1인당 수량을 소수점 아래 6자리 이내의 양수로 입력해 주세요.`);
      const quantity = raw ? Number(raw) : defaultDistributionQuantity(stock, requested, product.id);
      if (quantity <= 0) throw Error(`${product.name}은 자동으로 나눌 수 있는 수량이 부족합니다. 1인당 수량을 직접 입력하거나 배분 인원을 확인해 주세요.`);
      const values = [...result.rows.map(row => ({ productId: row.productId, perPersonQuantity: row.perPersonQuantity })), { productId: product.id, perPersonQuantity: quantity }];
      const next = reviewDistribution(stock, requested, values);
      if (values.some(value => value.perPersonQuantity > 0 && !next.rows.some(row => row.productId === value.productId))) {
        setError(next.issues.join('\n') || '입력한 수량으로 추가할 수 없습니다. 수량을 확인해 주세요.');
        return;
      }
      accept(next);
    } catch (reason) { setError(reasonText(reason)); }
  }
  const working = busy || recommending;
  const editDirty = !!result && result.rows.some(row => (drafts[row.productId] ?? '') !== String(row.perPersonQuantity));
  const key = query.trim().toLocaleLowerCase();
  const productMap = new Map(stock?.products.map(product => [product.id, product]) ?? []);
  const lots = (stock?.lots ?? []).filter(lot => {
    const product = productMap.get(lot.productId);
    return !key || [product?.name, product?.barcode, lot.location].some(value => value?.toLocaleLowerCase().includes(key));
  }).sort((a, b) => (a.expiryDate || '9999').localeCompare(b.expiryDate || '9999') || a.location.localeCompare(b.location));
  const header = <View style={styles.header}>
    <Pressable testID="back-button" accessibilityRole="button" accessibilityLabel="뒤로" onPress={onBack} style={styles.headerButton}><BackIcon /></Pressable>
    <Text accessibilityRole="header" style={styles.title}>배분 추천</Text>
    <Pressable testID="distribution-refresh" accessibilityRole="button" accessibilityLabel="재고 새로고침" disabled={working} onPress={() => { setNotice('재고를 다시 불러온 뒤 새로 추천해 주세요.'); void load(); }} style={[styles.headerButton, styles.refresh]}><Text style={styles.link}>새로고침</Text></Pressable>
  </View>;
  return <SafeAreaView testID="section-screen" style={styles.screen}>
    <View testID="distribution-screen" style={styles.content}>
      {header}
      {busy ? <View style={styles.status}><ActivityIndicator accessibilityLabel="배분용 재고 불러오는 중" color={colors.primary} /><Text style={styles.body}>보관장소와 기한별 남은 재고를 확인하고 있습니다.</Text></View> : loadError ? <View style={styles.status}><Text testID="distribution-load-error" accessibilityRole="alert" style={styles.body}>{loadError}</Text><Pressable accessibilityRole="button" onPress={() => { void load(); }} style={styles.linkButton}><Text style={styles.link}>다시 시도</Text></Pressable></View> : <FlatList ref={list} data={lots} keyExtractor={lot => lot.id} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets contentContainerStyle={styles.list}
        ListHeaderComponent={<View style={styles.form}>
          <Text style={styles.body}>모든 이용자에게 같은 품목과 같은 수량을 제공하는 공통 꾸러미를 추천합니다.</Text>
          <View style={styles.inputRow}>
            <Field label="배분 인원 (명)"><TextInput testID="distribution-recipients" editable={!working} accessibilityLabel="배분 인원" placeholder="인원 입력" value={recipients} keyboardType="number-pad" maxLength={6} onChangeText={value => { setRecipients(value); invalidate(); }} style={styles.input} /></Field>
            <Field label="목표 품목 수"><TextInput testID="distribution-item-count" editable={!working} accessibilityLabel="공통 품목 수" value={maxItems} keyboardType="number-pad" maxLength={2} onChangeText={value => { setMaxItems(value); invalidate(); }} style={styles.input} /></Field>
          </View>
          <Field label="배분일"><TextInput testID="distribution-date" editable={!working} accessibilityLabel="배분일, 연월일" placeholder="YYYY-MM-DD" value={day} maxLength={10} autoCorrect={false} onChangeText={value => { setDay(value); invalidate(); }} style={styles.input} /></Field>
          <Pressable testID="distribution-advanced" accessibilityRole="button" accessibilityState={{ expanded: advanced }} onPress={() => setAdvanced(value => !value)} style={styles.linkButton}><Text style={styles.link}>추천 조건 {advanced ? '접기' : '더 보기'}</Text></Pressable>
          {advanced && <View style={styles.form}>
            <Field label="기한 임박 기준 (일)"><TextInput testID="distribution-near-days" editable={!working} accessibilityLabel="기한 임박 기준 일수" value={nearDays} keyboardType="number-pad" maxLength={3} onChangeText={value => { setNearDays(value); invalidate(); }} style={styles.input} /></Field>
            <Text style={styles.note}>배분일을 기준으로 우선 출고를 고려할 기간입니다. 현장 운영에 맞게 조정하세요.</Text>
            <View style={styles.lineHeading}><Text style={styles.body}>기한 미등록 재고 포함</Text><Switch testID="distribution-undated" disabled={working} accessibilityLabel="기한 미등록 재고 포함" value={includeUndated} onValueChange={value => { setIncludeUndated(value); invalidate(); }} trackColor={{ true: colors.primary }} /></View>
            <Text style={styles.sectionTitle}>꾸러미 1인당 영양목표 (선택)</Text>
            <Text style={styles.note}>목표를 알고 있을 때 입력하세요. 비워 두면 식품군 다양성과 확인된 영양정보를 함께 고려합니다.</Text>
            <View style={styles.inputRow}>
              <Field label="열량 (kcal)"><TextInput testID="distribution-energy-target" editable={!working} accessibilityLabel="꾸러미 열량 목표, 선택" placeholder="선택 입력" value={energyTarget} keyboardType="decimal-pad" maxLength={12} onChangeText={value => { setEnergyTarget(value); invalidate(); }} style={styles.input} /></Field>
              <Field label="단백질 (g)"><TextInput testID="distribution-protein-target" editable={!working} accessibilityLabel="꾸러미 단백질 목표, 선택" placeholder="선택 입력" value={proteinTarget} keyboardType="decimal-pad" maxLength={12} onChangeText={value => { setProteinTarget(value); invalidate(); }} style={styles.input} /></Field>
            </View>
          </View>}
          {!!notice && <Text testID="distribution-notice" accessibilityRole="alert" style={styles.note}>{notice}</Text>}
          {!!error && <Text testID="distribution-error" accessibilityRole="alert" style={styles.body}>{error}</Text>}
          {stock?.warnings.map((warning, i) => <Text key={`stock-${i}`} style={styles.note}>{warning}</Text>)}
          {result && <View testID="distribution-result" style={styles.results}>
            <Text style={styles.sectionTitle}>공통 꾸러미 {result.rows.length}개 품목</Text>
            {editDirty ? <Text testID="distribution-editing" style={styles.note}>수량 수정 적용을 누르면 필요량과 영양정보를 다시 계산합니다.</Text> : !result.feasible ? <Text testID="distribution-infeasible" accessibilityRole="alert" style={styles.body}>이 구성으로는 배분 조건을 충족할 수 없습니다. 아래 사유를 확인해 주세요.</Text> : <Text style={styles.note}>{recipients}명 모두에게 아래 품목과 수량을 동일하게 제공합니다.</Text>}
            {!editDirty && result.issues.map((issue, index) => <Text key={`issue-${index}`} style={styles.body}>{issue}</Text>)}
            {result.rows.map(row => <View testID={`distribution-result-${row.productId}`} key={row.productId} style={styles.resultRow}>
              <View style={styles.lineHeading}><Text style={styles.name}>{row.name}</Text><Pressable testID={`distribution-remove-${row.productId}`} accessibilityRole="button" accessibilityLabel={`${row.name} 꾸러미에서 제외`} accessibilityState={{ disabled: editDirty || working }} disabled={editDirty || working} onPress={() => removeProduct(row.productId)} style={[styles.linkButton, (editDirty || working) && styles.disabled]}><Text style={styles.link}>제외</Text></Pressable></View>
              <View style={styles.lineHeading}><Text style={styles.body}>1인당 수량 ({row.unit})</Text><TextInput testID={`distribution-quantity-${row.productId}`} editable={!working} accessibilityLabel={`${row.name} 1인당 수량, ${row.unit}`} value={drafts[row.productId] ?? ''} keyboardType="decimal-pad" maxLength={19} onChangeText={value => { setDrafts(previous => ({ ...previous, [row.productId]: value })); setError(''); }} style={[styles.input, styles.quantityInput]} /></View>
              {!editDirty && <>
                <Text testID={`distribution-total-${row.productId}`} style={styles.body}>전체 필요 {number(row.totalQuantity)} {row.unit} · 남을 재고 {number(row.remainingQuantity)} {row.unit}</Text>
                {row.lots.map(pick => <Text key={pick.lotId} style={styles.note}>{pick.location || '장소 미지정'} · {pick.expiryDate ? `${pick.deadlineType} ${pick.expiryDate}` : '기한 미등록'} · {number(pick.quantity)} {row.unit} 출고 예정</Text>)}
                <Text style={styles.note}>{row.reasons.join(' · ')}</Text>
                {row.mixed && <Text style={styles.note}>혼합 물품: 세부 영양량은 식단 요청 때 확인합니다.</Text>}
              </>}
            </View>)}
            {editDirty && <Pressable testID="distribution-apply-quantities" accessibilityRole="button" onPress={applyEdits} style={styles.secondary}><Text style={styles.link}>수량 수정 적용</Text></Pressable>}
            {!editDirty && <>
              <View testID="distribution-nutrition" style={styles.nutrition}>
                <Text style={styles.sectionTitle}>1인당 확인된 영양량 합계</Text>
                <Metric label="열량" unit="kcal" metric={result.nutrition.energyKcal} />
                <Metric label="단백질" unit="g" metric={result.nutrition.proteinG} />
                <Metric label="나트륨" unit="mg" metric={result.nutrition.sodiumMg} />
                <Metric label="포화지방" unit="g" metric={result.nutrition.saturatedFatG} />
                <Text style={styles.note}>미확인·혼합 물품의 영양량은 합계에 포함하지 않습니다. 공공 DB 참고값은 추정값이며, 이 합계만으로 전체 꾸러미의 영양 충족 여부를 판단할 수 없습니다.</Text>
              </View>
              {result.warnings.map((warning, index) => <Text key={`warning-${index}`} style={styles.note}>{warning}</Text>)}
              {result.urgentUnallocated.length > 0 && <View testID="distribution-urgent-leftovers" style={styles.nutrition}>
                <Text style={styles.sectionTitle}>기한 임박 재고 중 남는 물품</Text>
                {result.urgentUnallocated.map(lot => <Text key={lot.lotId} style={styles.body}>{lot.name} · {lot.location || '장소 미지정'} · {lot.expiryDate} · {number(lot.quantity)} {productMap.get(lot.productId)?.unit ?? ''}</Text>)}
                <Text style={styles.note}>모두에게 같은 수량으로 제공하기 어려운 재고도 포함됩니다. 별도 출고 계획을 확인해 주세요.</Text>
              </View>}
            </>}
          </View>}
          <View style={styles.selectorHeading}>
            <Text style={styles.sectionTitle}>우선 출고 물품 (선택)</Text>
            <Text style={styles.note}>창고 배치 등을 고려해 먼저 내보낼 재고를 선택할 수 있습니다. 선택하지 않아도 추천할 수 있습니다. 선택 후 꾸러미 추천을 누르세요.</Text>
            {priority.length > 0 && <Pressable testID="distribution-clear-priority" accessibilityRole="button" disabled={working} onPress={() => { setPriority([]); invalidate(); }} style={styles.linkButton}><Text style={styles.link}>우선 출고 선정 {priority.length}건 해제</Text></Pressable>}
            <TextInput testID="distribution-stock-query" editable={!working} accessibilityLabel="배분 물품명, 바코드 또는 보관장소 검색" placeholder="물품명 · 바코드 · 보관장소 검색" value={query} onChangeText={setQuery} autoCorrect={false} style={styles.input} />
          </View>
        </View>}
        ListEmptyComponent={<Text testID="distribution-stock-empty" style={styles.note}>{key ? '검색 결과가 없습니다.' : '현재 남은 재고가 없습니다.'}</Text>}
        renderItem={({ item: lot }) => {
          const product = productMap.get(lot.productId), selected = priority.includes(lot.id);
          const reason = unavailable(lot, product, day, includeUndated);
          return <View testID={`distribution-lot-${lot.id}`} style={styles.lot}>
            <Pressable testID={`distribution-priority-${lot.id}`} accessibilityRole="checkbox" accessibilityLabel={`${product?.name ?? '물품'} ${lot.location || '장소 미지정'} ${lot.expiryDate || '기한 미등록'} 우선 출고`} accessibilityState={{ checked: selected, disabled: working || (!!reason && !selected) }} disabled={working || (!!reason && !selected)} onPress={() => { setPriority(previous => previous.includes(lot.id) ? previous.filter(id => id !== lot.id) : [...previous, lot.id]); invalidate(); }} style={styles.lotPress}>
              <View style={[styles.check, selected && styles.checked]}>{selected && <Text accessible={false} style={styles.checkText}>✓</Text>}</View>
              <View style={styles.lotText}>
                <Text style={styles.name}>{product?.name ?? '물품 확인 필요'}</Text>
                <Text style={styles.body}>{lot.location || '장소 미지정'} · {number(lot.quantity)} {product?.unit ?? ''}</Text>
                <Text style={styles.note}>{lot.expiryDate ? `${lot.deadlineType} ${lot.expiryDate}` : '기한 미등록 · 배분 전 확인 필요'}</Text>
                {!!reason && <Text style={styles.note}>{reason}</Text>}
              </View>
            </Pressable>
            {result && product && !reason && !result.rows.some(row => row.productId === product.id) && <View style={styles.addSection}>
              <Text style={styles.note}>직접 추가할 1인당 수량 ({product.unit})</Text>
              <View style={styles.lineHeading}>
                <TextInput testID={`distribution-add-quantity-${lot.id}`} accessibilityLabel={`${product.name} 직접 추가할 1인당 수량, ${product.unit}`} placeholder="자동 계산" editable={!working && !editDirty} keyboardType="decimal-pad" maxLength={19} value={addDrafts[product.id] ?? ''} onChangeText={value => { setAddDrafts(previous => ({ ...previous, [product.id]: value })); setError(''); }} style={[styles.input, styles.quantityInput]} />
                <Pressable testID={`distribution-add-${lot.id}`} accessibilityRole="button" accessibilityLabel={`${product.name} 꾸러미에 직접 추가`} accessibilityState={{ disabled: editDirty || working }} disabled={editDirty || working} onPress={() => addProduct(product)} style={[styles.linkButton, (editDirty || working) && styles.disabled]}><Text style={styles.link}>꾸러미에 직접 추가</Text></Pressable>
              </View>
              <Text style={styles.note}>비워 두면 재고와 배분 인원에 맞춰 수량을 계산합니다.</Text>
            </View>}
          </View>;
        }} />}
      {!busy && !loadError && <View style={styles.bottom}>
        <Text style={styles.note}>조회한 재고를 기준으로 추천합니다. 추천·수정으로 재고가 차감되지는 않으며 실제 제공은 FMS에 등록해 주세요.</Text>
        <Pressable testID="distribution-recommend" accessibilityRole="button" accessibilityLabel="공통 꾸러미 추천" disabled={!stock || working} accessibilityState={{ disabled: !stock || working, busy: recommending }} onPress={recommend} style={styles.primary}><Text style={styles.primaryText}>{recommending ? '최신 재고 확인 중…' : '꾸러미 추천'}</Text></Pressable>
      </View>}
    </View>
  </SafeAreaView>;
}

function Field({ label, children }: { label: string; children: ReactNode }) { return <View style={styles.field}><Text style={styles.body}>{label}</Text>{children}</View>; }
function Metric({ label, unit, metric }: { label: string; unit: string; metric: DistributionMetric }) {
  return <Text style={styles.body}>{label} {metric.knownItems > 0 ? `${number(metric.value)} ${unit}` : '미확인'} · {metric.knownItems}/{metric.totalItems}개 품목 확인</Text>;
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { flex: 1, width: '100%', maxWidth: 500, alignSelf: 'center', paddingHorizontal: 24 },
  header: { flexDirection: 'row', alignItems: 'center', paddingTop: 16, paddingBottom: 12 },
  headerButton: { minWidth: 64, minHeight: 48, justifyContent: 'center' }, refresh: { alignItems: 'flex-end' },
  title: { flex: 1, textAlign: 'center', fontSize: 23, fontWeight: '700', color: colors.text },
  body: { color: colors.body, fontSize: 15, lineHeight: 23 }, note: { color: colors.body, fontSize: 13, lineHeight: 21 },
  link: { color: colors.primary, fontSize: 15, fontWeight: '600', lineHeight: 23 }, linkButton: { minHeight: 44, justifyContent: 'center', paddingVertical: 8 },
  name: { color: colors.text, fontSize: 17, fontWeight: '700', flexShrink: 1 },
  sectionTitle: { color: colors.text, fontSize: 18, fontWeight: '700', lineHeight: 26 },
  field: { gap: 6, flex: 1 }, inputRow: { flexDirection: 'row', gap: 12 },
  input: { minHeight: 48, borderWidth: 1, borderColor: colors.cardBorder, borderRadius: 12, padding: 12, color: colors.text, fontSize: 16 },
  list: { paddingBottom: 24 }, form: { gap: 16 }, lineHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  status: { paddingTop: 32, alignItems: 'center', gap: 16 },
  results: { gap: 14, paddingTop: 12 }, resultRow: { gap: 10, paddingBottom: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.cardBorder },
  quantityInput: { width: 100 }, nutrition: { gap: 8, paddingVertical: 12 },
  selectorHeading: { gap: 10, paddingTop: 16 }, lot: { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.cardBorder, paddingVertical: 12 },
  lotPress: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 12 }, lotText: { flex: 1, gap: 4 },
  check: { width: 24, height: 24, borderRadius: 6, borderWidth: 1, borderColor: colors.avatarPerson, alignItems: 'center', justifyContent: 'center' },
  checked: { backgroundColor: colors.primary, borderColor: colors.primary }, checkText: { color: colors.background, fontWeight: '700' },
  addSection: { marginLeft: 36, gap: 6, paddingTop: 8 },
  bottom: { paddingVertical: 10, gap: 8, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.cardBorder },
  primary: { minHeight: 52, backgroundColor: colors.primary, borderRadius: 14, alignItems: 'center', justifyContent: 'center', padding: 12 },
  primaryText: { color: colors.background, fontSize: 17, fontWeight: '700' },
  secondary: { minHeight: 48, borderWidth: 1, borderColor: colors.primary, borderRadius: 12, alignItems: 'center', justifyContent: 'center', padding: 10 },
  disabled: { opacity: 0.45 },
});
