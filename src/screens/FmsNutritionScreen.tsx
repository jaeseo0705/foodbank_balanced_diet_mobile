import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { BackIcon } from '../components/TaskIcons';
import { useFmsCloud } from '../context/FmsCloudContext';
import type { FmsFood } from '../lib/nutritionValidation';
import { colors, radius } from '../theme';
import { NutritionRegistrationScreen } from './NutritionRegistrationScreen';
import { RegisteredNutritionScreen } from './RegisteredNutritionScreen';
import { hasRegisteredNutrition, readRegisteredNutrition, registeredBasisLabel, registeredDateLabel, registrationKind } from '../lib/registeredNutrition';

export function FmsNutritionScreen({ onBack }: { onBack: () => void }) {
  const client = useFmsCloud();
  const [products, setProducts] = useState<FmsFood[]>([]);
  const [food, setFood] = useState<FmsFood>();
  const [section, setSection] = useState<'register' | 'browse'>('register');
  const [viewing, setViewing] = useState<string>();
  const [choosing, setChoosing] = useState(true), [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [listMode, setListMode] = useState<'individual' | 'mixed'>('individual');
  const [savingId, setSavingId] = useState<string>(), [policyError, setPolicyError] = useState('');
  const savingPolicy = useRef(false), confirmingPolicy = useRef(false), active = useRef(true);
  const sequence = useRef(0);
  const load = useCallback(async () => {
    if (savingPolicy.current) return;
    const current = ++sequence.current; setBusy(true); setError(''); setPolicyError('');
    try { const values = await client.loadProducts(); if (current === sequence.current) setProducts(values); }
    catch (error) { if (current === sequence.current) setError(error instanceof Error ? error.message : '물품을 불러오지 못했습니다.'); }
    finally { if (current === sequence.current) setBusy(false); }
  }, [client]);
  useEffect(() => { active.current = true; void load(); return () => { active.current = false; sequence.current++; }; }, [load]);
  const closePicker = () => {
    if (food && products.some(p => p.id === food.id && p.workspaceUserId === food.workspaceUserId && p.nutritionRegistrationMode === 'mixed')) { setFood(undefined); return; }
    if (food) setChoosing(false); else onBack();
  };
  useEffect(() => {
    if (!choosing || food || viewing) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { onBack(); return true; });
    return () => subscription.remove();
  }, [choosing, food, viewing, onBack]);
  function choose(product: FmsFood) {
    if (savingPolicy.current || product.nutritionRegistrationMode === 'mixed') return;
    setFood(product); setChoosing(false); setQuery('');
  }
  function finishRegistration(revision: number) {
    if (!food) return;
    setProducts(current => current.map(product => product.id === food.id && product.workspaceUserId === food.workspaceUserId
      ? { ...product, nutritionRevision: revision } : product));
    setFood(undefined);
    setChoosing(true);
    void load();
  }
  async function saveMode(product: FmsFood, mode: 'individual' | 'mixed') {
    if (savingPolicy.current || !active.current) return;
    savingPolicy.current = true;
    const current = ++sequence.current;
    setBusy(false); setSavingId(product.id); setPolicyError('');
    try {
      const revision = await client.setNutritionRegistrationMode(product, mode);
      if (current !== sequence.current) return;
      setProducts(values => values.map(value => value.id === product.id && value.workspaceUserId === product.workspaceUserId
        ? { ...value, nutritionRegistrationMode: mode, nutritionPolicyRevision: revision } : value));
      if (food?.id === product.id && mode === 'mixed') { setFood(undefined); setChoosing(true); }
      else if (food?.id === product.id) setFood(value => value ? { ...value, nutritionRegistrationMode: mode, nutritionPolicyRevision: revision } : value);
    } catch (cause) {
      if (current === sequence.current) setPolicyError(cause instanceof Error ? cause.message : '등록 대상 설정을 저장하지 못했습니다. 다시 시도해 주세요.');
    } finally {
      savingPolicy.current = false;
      if (current === sequence.current) setSavingId(undefined);
    }
  }
  function changeMode(product: FmsFood) {
    if (savingPolicy.current || confirmingPolicy.current || busy) return;
    if (product.nutritionRegistrationMode === 'mixed') { void saveMode(product, 'individual'); return; }
    confirmingPolicy.current = true;
    Alert.alert('영양정보 등록에서 제외할까요?',
      '빵·떡처럼 여러 종류가 섞이는 물품에 사용할 수 있습니다. 재고와 배분에는 계속 포함되며, 이미 등록한 영양정보도 보존됩니다. 필요하면 등록 대상으로 되돌릴 수 있습니다.', [
        { text: '취소', style: 'cancel', onPress: () => { confirmingPolicy.current = false; } },
        { text: '제외', onPress: () => { confirmingPolicy.current = false; void saveMode(product, 'mixed'); } },
      ], { onDismiss: () => { confirmingPolicy.current = false; } });
  }
  const key = query.trim().toLocaleLowerCase();
  const inMode = products.filter(p => section === 'browse' ? hasRegisteredNutrition(p) : (p.nutritionRegistrationMode === 'mixed' ? 'mixed' : 'individual') === listMode);
  const filtered = inMode.filter(p => [p.name, p.barcode, p.brand].some(v => v?.toLocaleLowerCase().includes(key)));
  const viewed = products.find(product => `${product.workspaceUserId}:${product.id}` === viewing);
  useEffect(() => { if (viewing && !busy && !error && !viewed) setViewing(undefined); }, [viewing, viewed, busy, error]);
  const selector = <SafeAreaView testID="section-screen" style={styles.screen}>
    <View testID="fms-product-picker" style={styles.content}>
      <View style={styles.header}>
        <Pressable testID="back-button" accessibilityRole="button" accessibilityLabel="뒤로" onPress={closePicker} style={styles.back}><BackIcon /></Pressable>
        <Text accessibilityRole="header" style={styles.title}>{food ? '물품 선택' : '영양성분 등록'}</Text>
        <Pressable testID="fms-products-refresh" accessibilityRole="button" accessibilityLabel="물품 새로고침" disabled={busy || !!savingId} onPress={load} style={styles.back}><Text style={styles.link}>새로고침</Text></Pressable>
      </View>
      {!food && <View style={styles.tabs}>
        {(['register', 'browse'] as const).map(value => <Pressable key={value} testID={`nutrition-section-${value}`} accessibilityRole="tab" accessibilityState={{ selected: section === value }} disabled={!!savingId} onPress={() => { setSection(value); setQuery(''); setPolicyError(''); }} style={[styles.tab, section === value && styles.activeTab]}>
          <Text style={[styles.tabText, section === value && styles.activeTabText]}>{value === 'register' ? '등록' : '조회'}</Text>
        </Pressable>)}
      </View>}
      {section === 'register' && <Text style={styles.body}>영양정보를 등록할 FMS 물품을 선택해 주세요.</Text>}
      {section === 'register' && <View style={styles.tabs}>
        {(['individual', 'mixed'] as const).map(mode => <Pressable key={mode} testID={`fms-products-${mode}`} accessibilityRole="tab" accessibilityState={{ selected: listMode === mode }} disabled={!!savingId} onPress={() => { setListMode(mode); setPolicyError(''); }} style={[styles.tab, listMode === mode && styles.activeTab]}>
          <Text style={[styles.tabText, listMode === mode && styles.activeTabText]}>{mode === 'mixed' ? '등록 제외' : '등록 대상'}</Text>
        </Pressable>)}
      </View>}
      {section === 'register' && listMode === 'mixed' && <Text style={styles.body}>영양정보 등록에서 제외한 혼합 물품입니다. 재고와 배분에는 계속 포함됩니다.</Text>}
      <TextInput placeholderTextColor={colors.placeholder} testID="fms-product-search" accessibilityLabel="물품명 또는 바코드 검색" value={query} onChangeText={setQuery} placeholder="물품명 또는 바코드 검색" autoCorrect={false} style={styles.search} />
      {!!policyError && <Text testID="fms-policy-error" accessibilityRole="alert" style={styles.body}>{policyError}</Text>}
      {section === 'browse' && !busy && !error && <Text testID="registered-nutrition-count" style={styles.body}>등록된 물품 {filtered.length}</Text>}
      {busy ? <ActivityIndicator accessibilityLabel="물품 불러오는 중" color={colors.primary} /> : error ? <View accessibilityRole="alert"><Text testID="fms-products-error" style={styles.body}>{error}</Text><Pressable onPress={load} accessibilityRole="button" style={styles.back}><Text style={styles.link}>다시 시도</Text></Pressable></View> :
        <FlatList data={filtered} keyExtractor={p => `${p.workspaceUserId}:${p.id}`} keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.list} ListEmptyComponent={<Text testID="fms-products-empty" style={styles.body}>{key ? '검색 결과가 없습니다.' : section === 'browse' ? '등록된 영양정보가 없습니다.' : !products.length ? '등록된 물품이 없습니다. FMS에서 물품을 등록한 뒤 새로고침해 주세요.' : listMode === 'mixed' ? '등록에서 제외한 물품이 없습니다.' : '현재 등록 대상 물품이 없습니다. 등록 제외 목록에서 변경할 수 있습니다.'}</Text>}
          renderItem={({ item }) => section === 'browse' ? <Pressable testID={`registered-product-${item.id}`} accessibilityRole="button" accessibilityLabel={`${item.name} 영양정보 조회`} onPress={() => setViewing(`${item.workspaceUserId}:${item.id}`)} style={styles.product}>
            <Text style={styles.name}>{item.name}</Text>
            <Text style={styles.body}>바코드 {item.barcode || '없음'}</Text>
            {(() => { const saved = readRegisteredNutrition(item.nutrition); return saved ? <>
              <Text style={styles.body}>{registeredBasisLabel(saved)}</Text>
              <Text style={styles.note}>{registrationKind(saved)} · {registeredDateLabel(saved.savedAt)}</Text>
            </> : <Text style={styles.note}>영양정보 확인 필요</Text>; })()}
          </Pressable> : <View style={styles.product}>
            {listMode === 'mixed' ? <View testID={`fms-product-excluded-${item.id}`} style={styles.productInfo}>
              <Text style={styles.name}>{item.name}</Text>
              <Text style={styles.body}>바코드 {item.barcode || '없음'}</Text>
              <Text style={styles.body}>{[item.category, item.unit, item.brand].filter(Boolean).join(' · ')}</Text>
              <Text style={styles.note}>영양정보 등록 제외</Text>
            </View> : <Pressable testID={`fms-product-${item.id}`} accessibilityRole="button" accessibilityLabel={`${item.name} 선택`} disabled={!!savingId} onPress={() => choose(item)} style={styles.productInfo}>
              <Text style={styles.name}>{item.name}</Text>
              <Text style={styles.body}>바코드 {item.barcode || '없음'}</Text>
              <Text style={styles.body}>{[item.category, item.unit, item.brand].filter(Boolean).join(' · ')}</Text>
            </Pressable>}
            <Pressable testID={`fms-product-mode-${item.id}`} accessibilityRole="button" accessibilityLabel={`${item.name} ${listMode === 'mixed' ? '등록 대상으로 변경' : '영양정보 등록 제외'}`} disabled={!!savingId} onPress={() => changeMode(item)} style={styles.modeButton}>
              <Text style={styles.modeLink}>{savingId === item.id ? '저장 중…' : listMode === 'mixed' ? '등록 대상으로 변경' : '영양정보 등록 제외'}</Text>
            </Pressable>
          </View>} />}
    </View>
  </SafeAreaView>;
  if (section === 'browse' && viewed) return <RegisteredNutritionScreen key={`${viewed.workspaceUserId}:${viewed.id}:${viewed.nutritionRevision}`} food={viewed} onBack={() => setViewing(undefined)} onSaved={() => { setViewing(undefined); void load(); }} />;
  if (!food) return selector;
  return <View style={styles.screen}>
    <NutritionRegistrationScreen onNutritionSaved={finishRegistration} key={`${food.workspaceUserId}:${food.id}`} food={food} onChangeFood={() => { setChoosing(true); void load(); }} onBack={() => { setFood(undefined); setChoosing(true); void load(); }} />
    <Modal visible={choosing} animationType="slide" onRequestClose={closePicker}>
      <SafeAreaProvider style={styles.screen}>{selector}</SafeAreaProvider>
    </Modal>
  </View>;
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { flex: 1, width: '100%', maxWidth: 500, alignSelf: 'center', paddingHorizontal: 24, gap: 16 },
  header: { flexDirection: 'row', alignItems: 'center', paddingTop: 16 },
  back: { minWidth: 54, minHeight: 48, justifyContent: 'center' },
  title: { flex: 1, textAlign: 'center', fontSize: 23, fontWeight: '700', color: colors.text },
  link: { color: colors.primary, fontSize: 15, fontWeight: '600' },
  body: { color: colors.body, fontSize: 15, lineHeight: 23 },
  search: { minHeight: 50, borderWidth: 1, borderColor: colors.inputBorder, borderRadius: radius.control, padding: 12, color: colors.text, fontSize: 17 },
  list: { gap: 12, paddingBottom: 32 },
  product: { padding: 16, borderWidth: 1, borderColor: colors.cardBorder, backgroundColor: colors.cardTop, borderRadius: radius.card, gap: 6 },
  productInfo: { gap: 6 },
  modeButton: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start', paddingTop: 4 },
  modeLink: { color: colors.accentText, fontSize: 14, fontWeight: '600', textDecorationLine: 'underline' },
  note: { color: colors.body, fontSize: 14, lineHeight: 22 },
  tabs: { flexDirection: 'row', borderBottomWidth: 1, borderColor: colors.divider },
  tab: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderBottomWidth: 2, borderBottomColor: 'transparent' },
  activeTab: { borderBottomColor: colors.ink },
  tabText: { color: colors.body, fontSize: 15 },
  activeTabText: { color: colors.text, fontWeight: '700' },
  name: { color: colors.text, fontSize: 18, fontWeight: '700' },
});


