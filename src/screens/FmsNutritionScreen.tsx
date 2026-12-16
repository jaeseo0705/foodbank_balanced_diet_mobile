import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, FlatList, Modal, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { BackIcon } from '../components/TaskIcons';
import { useFmsCloud } from '../context/FmsCloudContext';
import type { FmsFood } from '../lib/nutritionValidation';
import { colors, radius } from '../theme';
import { NutritionRegistrationScreen } from './NutritionRegistrationScreen';
import { RegisteredNutritionScreen } from './RegisteredNutritionScreen';
import { canEditNutrition, hasRegisteredNutrition, readRegisteredNutrition, registeredBasisLabel, registeredDateLabel, registrationKind } from '../lib/registeredNutrition';

// One status per product: shown on the card and used for the two groups of the list.
function registrationStatus(product: FmsFood): string {
  if (!hasRegisteredNutrition(product)) return '미등록';
  const saved = readRegisteredNutrition(product.nutrition);
  return saved && canEditNutrition(product) ? `✓ 등록 완료 · ${registeredDateLabel(saved.savedAt)}` : '✓ 등록됨 · 다시 확인 필요';
}

type ProductAction = 'exclude' | 'restore' | 'delete';
type ProductMenu = { product: FmsFood; left: number; top: number };
const menuWidth = 220;

const actionLabel = (product: FmsFood) => canEditNutrition(product) ? '수정' : hasRegisteredNutrition(product) ? '재등록' : '등록';

function ProductMenuButton({ product, disabled, expanded, onOpen }: {
  product: FmsFood;
  disabled: boolean;
  expanded: boolean;
  onOpen: (product: FmsFood, x: number, y: number, width: number, height: number) => void;
}) {
  const button = useRef<View>(null);
  return <Pressable ref={button} testID={`fms-product-menu-${product.id}`} accessibilityRole="button"
    accessibilityLabel={`${product.name} 더보기`} accessibilityHint="영양정보 관리 메뉴 열기" accessibilityState={{ expanded, disabled }}
    disabled={disabled} onPress={() => button.current?.measureInWindow((x, y, width, height) => onOpen(product, x, y, width, height))}
    style={[styles.moreButton, expanded && styles.moreButtonOpen]}>
    <Text style={styles.name}>···</Text>
  </Pressable>;
}

export function FmsNutritionScreen({ onBack }: { onBack: () => void }) {
  const client = useFmsCloud();
  const { width, height } = useWindowDimensions();
  const [menu, setMenu] = useState<ProductMenu>();
  const [confirmation, setConfirmation] = useState<{ action: 'exclude' | 'delete'; product: FmsFood }>();
  const [products, setProducts] = useState<FmsFood[]>([]);
  const [food, setFood] = useState<FmsFood>();
  const [section, setSection] = useState<'register' | 'browse'>('register');
  const [viewing, setViewing] = useState<string>();
  const [choosing, setChoosing] = useState(true), [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [listMode, setListMode] = useState<'individual' | 'mixed'>('individual');
  const [savingId, setSavingId] = useState<string>(), [policyError, setPolicyError] = useState('');
  const savingAction = useRef(false), active = useRef(true);
  const sequence = useRef(0);
  const load = useCallback(async () => {
    if (savingAction.current) return;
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
    if (savingAction.current || product.nutritionRegistrationMode === 'mixed') return;
    setFood(product); setChoosing(false); setQuery('');
  }
  // Saved values open in the editor. Records that cannot be edited start a new registration.
  function open(product: FmsFood) {
    if (savingAction.current) return;
    if (canEditNutrition(product)) setViewing(`${product.workspaceUserId}:${product.id}`);
    else choose(product);
  }
  function restart(product: FmsFood) {
    setViewing(undefined); setSection('register');
    choose(product);
  }
  function finishRegistration(revision: number) {
    if (!food) return;
    setProducts(current => current.map(product => product.id === food.id && product.workspaceUserId === food.workspaceUserId
      ? { ...product, nutritionRevision: revision } : product));
    setFood(undefined);
    setChoosing(true);
    void load();
  }
  async function applyAction(product: FmsFood, action: ProductAction) {
    if (savingAction.current || !active.current || busy) return;
    savingAction.current = true;
    const current = ++sequence.current;
    setSavingId(product.id); setPolicyError('');
    try {
      const mode = action === 'exclude' ? 'mixed' : 'individual';
      const revision = action === 'delete'
        ? await client.deleteNutrition(product, product.nutritionRevision ?? 0)
        : await client.setNutritionRegistrationMode(product, mode);
      if (current !== sequence.current) return;
      const update = (value: FmsFood): FmsFood => action === 'delete'
        ? { ...value, nutrition: undefined, nutritionRevision: revision }
        : { ...value, nutritionRegistrationMode: mode, nutritionPolicyRevision: revision };
      const matches = (value: FmsFood) => value.id === product.id && value.workspaceUserId === product.workspaceUserId;
      setProducts(values => values.map(value => matches(value) ? update(value) : value));
      if (food && matches(food)) {
        if (action === 'exclude') { setFood(undefined); setChoosing(true); }
        else setFood(update(food));
      }
    } catch (cause) {
      if (current === sequence.current) setPolicyError(cause instanceof Error ? cause.message
        : action === 'delete' ? '영양정보를 삭제하지 못했습니다. 다시 시도해 주세요.' : '등록 대상 설정을 저장하지 못했습니다. 다시 시도해 주세요.');
    } finally {
      savingAction.current = false;
      if (current === sequence.current) setSavingId(undefined);
    }
  }
  function openMenu(product: FmsFood, x: number, y: number, buttonWidth: number, buttonHeight: number) {
    if (busy || savingAction.current) return;
    const popupHeight = hasRegisteredNutrition(product) ? 99 : 50;
    const below = y + buttonHeight;
    setMenu({ product, left: Math.max(8, Math.min(x + buttonWidth - menuWidth, width - menuWidth - 8)),
      top: below + popupHeight <= height - 16 ? below : Math.max(8, y - popupHeight) });
  }
  function requestConfirmation(product: FmsFood, action: 'exclude' | 'delete') {
    setMenu(undefined);
    setConfirmation({ action, product });
  }
  function confirmAction() {
    if (!confirmation) return;
    setConfirmation(undefined);
    void applyAction(confirmation.product, confirmation.action);
  }
  function dismissActions() {
    setMenu(undefined);
    setConfirmation(undefined);
  }
  const key = query.trim().toLocaleLowerCase();
  const inMode = products.filter(p => section === 'browse' ? hasRegisteredNutrition(p) : (p.nutritionRegistrationMode === 'mixed' ? 'mixed' : 'individual') === listMode);
  const filtered = inMode.filter(p => [p.name, p.barcode, p.brand].some(v => v?.toLocaleLowerCase().includes(key)));
  if (section === 'register' && listMode === 'individual') {
    filtered.sort((left, right) => Number(hasRegisteredNutrition(left)) - Number(hasRegisteredNutrition(right)));
  }
  const groups = section === 'register' && listMode === 'individual';
  const doneCount = filtered.filter(hasRegisteredNutrition).length;
  const groupTitle = (index: number) => {
    if (!groups) return undefined;
    const done = hasRegisteredNutrition(filtered[index]);
    if (index > 0 && hasRegisteredNutrition(filtered[index - 1]) === done) return undefined;
    return done ? { id: 'registered', label: '등록 완료', count: doneCount } : { id: 'unregistered', label: '미등록', count: filtered.length - doneCount };
  };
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
          renderItem={({ item, index }) => section === 'browse' ? <Pressable testID={`registered-product-${item.id}`} accessibilityRole="button" accessibilityLabel={`${item.name} 영양정보 조회`} onPress={() => setViewing(`${item.workspaceUserId}:${item.id}`)} style={styles.product}>
            <Text style={styles.name}>{item.name}</Text>
            <Text style={styles.body}>바코드 {item.barcode || '없음'}</Text>
            {(() => { const saved = readRegisteredNutrition(item.nutrition); return saved ? <>
              <Text style={styles.body}>{registeredBasisLabel(saved)}</Text>
              <Text style={styles.note}>{registrationKind(saved)} · {registeredDateLabel(saved.savedAt)}</Text>
            </> : <Text style={styles.note}>영양정보 확인 필요</Text>; })()}
          </Pressable> : <View style={styles.entry}>
            {(() => { const title = groupTitle(index); return title && <View testID={`fms-group-${title.id}`} style={[styles.group, index > 0 && styles.groupGap]}>
              <Text accessibilityRole="header" style={styles.groupTitle}>{title.label}</Text>
              <Text style={styles.groupCount}>{title.count}</Text>
            </View>; })()}
            <View style={styles.product}>
            {listMode === 'mixed' ? <>
              <View testID={`fms-product-excluded-${item.id}`} style={styles.productInfo}>
                <Text style={styles.name}>{item.name}</Text>
                <Text style={styles.body}>바코드 {item.barcode || '없음'}</Text>
                <Text style={styles.body}>{[item.category, item.unit, item.brand].filter(Boolean).join(' · ')}</Text>
                <Text style={styles.note}>영양정보 등록 제외</Text>
              </View>
              <Pressable testID={`fms-product-mode-${item.id}`} accessibilityRole="button" accessibilityLabel={`${item.name} 등록 대상으로 변경`}
                disabled={!!savingId} onPress={() => applyAction(item, 'restore')} style={styles.modeButton}>
                <Text style={styles.modeLink}>{savingId === item.id ? '저장 중…' : '등록 대상으로 변경'}</Text>
              </Pressable>
            </> : <View style={styles.productRow}>
              <Pressable testID={`fms-product-${item.id}`} accessibilityRole="button" accessibilityLabel={`${item.name} 선택, ${hasRegisteredNutrition(item) ? '등록 완료' : '미등록'}`}
                disabled={!!savingId} onPress={() => open(item)} style={[styles.productInfo, styles.productDetails]}>
                <Text testID={`fms-product-status-${item.id}`} style={[styles.status, hasRegisteredNutrition(item) ? styles.statusDone : styles.statusOpen]}>{registrationStatus(item)}</Text>
                <Text style={styles.name}>{item.name}</Text>
                <Text style={styles.body}>바코드 {item.barcode || '없음'}</Text>
                <Text style={styles.body}>{[item.category, item.unit, item.brand].filter(Boolean).join(' · ')}</Text>
              </Pressable>
              <View style={styles.productActions}>
                <ProductMenuButton product={item} disabled={!!savingId} expanded={menu?.product.id === item.id} onOpen={openMenu} />
                <Pressable testID={`fms-product-register-${item.id}`} accessibilityRole="button"
                  accessibilityLabel={`${item.name} ${actionLabel(item)}`}
                  disabled={!!savingId} onPress={() => open(item)} style={[styles.registerButton, !hasRegisteredNutrition(item) && styles.registerButtonOpen]}>
                  <Text style={[styles.link, !hasRegisteredNutrition(item) && styles.registerTextOpen]}>{savingId === item.id ? '저장 중…' : actionLabel(item)}</Text>
                </Pressable>
              </View>
            </View>}
            </View>
          </View>} />}
    </View>
    <Modal transparent visible={!!(menu || confirmation)} animationType="none" onRequestClose={dismissActions}>
      <View style={confirmation ? styles.dialogBackdrop : styles.menuOverlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={dismissActions} accessible={false} />
        {menu && <View style={[styles.menu, { left: menu.left, top: menu.top }]} accessibilityViewIsModal>
          <Pressable testID={`fms-product-mode-${menu.product.id}`} accessibilityRole="button" style={styles.menuItem}
            onPress={() => requestConfirmation(menu.product, 'exclude')}>
            <Text style={styles.body}>영양정보 등록 제외</Text>
          </Pressable>
          {hasRegisteredNutrition(menu.product) && <Pressable testID={`fms-product-delete-${menu.product.id}`} accessibilityRole="button"
            style={[styles.menuItem, styles.menuDivider]} onPress={() => requestConfirmation(menu.product, 'delete')}>
            <Text style={[styles.link, styles.danger]}>영양정보 삭제</Text>
          </Pressable>}
        </View>}
        {confirmation && <View style={styles.dialog} accessibilityViewIsModal>
          <Text accessibilityRole="header" style={styles.dialogTitle}>{confirmation.action === 'delete' ? '영양정보 삭제' : '영양정보 등록 제외'}</Text>
          <Text style={styles.dialogBody}>{confirmation.action === 'delete'
            ? `${confirmation.product.name}의 영양정보를 삭제할까요?
물품과 재고는 유지됩니다.`
            : `${confirmation.product.name}을(를) 영양정보 등록에서 제외할까요?
재고와 배분에는 계속 포함되며, 저장된 영양정보는 보존됩니다.`}</Text>
          <View style={styles.dialogActions}>
            <Pressable testID="fms-product-action-cancel" accessibilityRole="button" style={styles.dialogButton} onPress={dismissActions}>
              <Text style={styles.link}>취소</Text>
            </Pressable>
            <Pressable testID="fms-product-action-confirm" accessibilityRole="button" style={[styles.dialogButton, styles.dialogDivider]} onPress={confirmAction}>
              <Text style={[styles.link, confirmation.action === 'delete' && styles.danger]}>{confirmation.action === 'delete' ? '삭제' : '제외'}</Text>
            </Pressable>
          </View>
        </View>}
      </View>
    </Modal>
  </SafeAreaView>;
  if (viewed) return <RegisteredNutritionScreen startEditing={section === 'register'} onRestart={() => restart(viewed)} key={`${viewed.workspaceUserId}:${viewed.id}:${viewed.nutritionRevision}`} food={viewed} onBack={() => setViewing(undefined)} onSaved={() => { setViewing(undefined); void load(); }} />;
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
  entry: { gap: 12 },
  group: { flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: 1.5, borderTopColor: colors.ink, paddingTop: 10 },
  groupGap: { marginTop: 16 },
  groupTitle: { color: colors.text, fontSize: 17, fontWeight: '700' },
  groupCount: { color: colors.accentText, fontSize: 17, fontWeight: '700' },
  status: { alignSelf: 'flex-start', fontSize: 14, lineHeight: 20, fontWeight: '700' },
  statusOpen: { color: colors.text, borderWidth: 1, borderColor: colors.ink, borderRadius: 4, paddingHorizontal: 8 },
  statusDone: { color: colors.body, fontWeight: '600' },
  productInfo: { gap: 6 },
  productRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  productDetails: { flex: 1 },
  productActions: { alignItems: 'flex-end' },
  moreButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22 },
  moreButtonOpen: { backgroundColor: colors.avatarBackground },
  registerButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  registerButtonOpen: { paddingHorizontal: 14, borderRadius: radius.control, backgroundColor: colors.primary },
  registerTextOpen: { color: colors.background },
  menuOverlay: { flex: 1 },
  menu: {
    position: 'absolute', width: menuWidth, backgroundColor: colors.background, borderColor: colors.cardBorder,
    borderWidth: 1, borderRadius: radius.card, boxShadow: '0 3px 10px #53617C26', elevation: 4,
  },
  menuItem: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 16 },
  menuDivider: { borderTopWidth: 1, borderColor: colors.divider },
  danger: { color: colors.danger },
  dialogBackdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 24, backgroundColor: '#15181D55' },
  dialog: { width: '100%', maxWidth: 380, borderRadius: radius.dialog, backgroundColor: colors.background },
  dialogTitle: { paddingTop: 24, marginHorizontal: 20, textAlign: 'center', color: colors.text, fontSize: 18, fontWeight: '700' },
  dialogBody: { marginVertical: 16, marginHorizontal: 20, textAlign: 'center', color: colors.body, fontSize: 15, lineHeight: 23 },
  dialogActions: { flexDirection: 'row', borderTopWidth: 1, borderColor: colors.divider },
  dialogButton: { flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  dialogDivider: { borderLeftWidth: 1, borderColor: colors.divider },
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


