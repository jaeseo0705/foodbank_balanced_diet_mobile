import { useContext, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { colors, radius } from '../theme';
import type { OcrLine } from '../lib/ocr.types';
import type { NutritionLabelResult, NutritionValue } from '../lib/nutrition.types';
import { describeNutritionBasis, formatBasisText, inLabelOrder, insertInLabelOrder, isPartOfAbove, orderNutritionValues } from '../lib/nutritionReview';
import { makeManualNutrient } from '../lib/nutrientCatalog';
import { NutrientPicker } from './NutrientPicker';
import { QuantityInput, UnitPicker } from './QuantityInput';
import { isNutritionNumber } from '../lib/nutritionValidation';
import type { FmsFood } from '../lib/nutritionValidation';
import { FmsCloudContext } from '../context/FmsCloudContext';
import { SaveResultUnknownError } from '../lib/saveResult';
import { measuredFmsPackage, prepareNutritionRegistration, resolveNutritionBasis, sameDimension, type NormalizedNutrition, type NutritionRegistration, type PackageStatus, type Preparation } from '../lib/nutritionNormalization';
import { publicFoodDetails } from '../lib/publicFood';

function readBasis(text: string, original: NutritionLabelResult['basis']) {
  try { return resolveNutritionBasis(text, original); } catch { return undefined; }
}
const basisPresets = ['총 내용량 당', '100g 당', '100mL 당'];
const boundNames = { lt: '미만', lte: '이하', gt: '초과', gte: '이상' };

function ValueRow({ item, part, id, value, locked, status, onConfirm, operator, onOperatorChange, onChange, onRemove, onMoveUp, onMoveDown }: {
  part?: boolean; status?: 'empty' | 'check'; onConfirm?: () => void; item: NutritionValue; operator?: NutritionValue['operator']; onOperatorChange: (operator: NutritionValue['operator']) => void; id: string; value: string; locked: boolean; onChange: (value: string) => void; onRemove?: () => void; onMoveUp?: () => void; onMoveDown?: () => void;
}) {
  const uncertain = item.state === 'conflict' || item.alternatives.length > 0;
  const bound = operator ? boundNames[operator] : '';
  const [editingBound, setEditingBound] = useState(false);
  const unit = [item.unit, item.unitQualifier].filter(Boolean).join(' ');
  return (
    <View testID={`nutrition-row-${item.code}`} style={styles.valueRow}>
      <View style={styles.valueLine}>
        <View style={[styles.nameLine, part && styles.partLine]}>
          <Text testID={`nutrition-name-${item.code}`} style={[styles.nameText, part && styles.partText]}>{item.name}</Text>
          {status && <Text testID={`nutrition-status-${item.code}`} style={styles.statusTag}>{status === 'empty' ? '입력 필요' : '확인 필요'}</Text>}
        </View>
        <QuantityInput testID={id} accessibilityLabel={`${item.name} 함량`} value={value}
          editable={!locked} onChangeText={onChange}
          placeholderTextColor={colors.placeholder} style={[styles.input, locked && styles.inputLocked, status && styles.inputAttention]} />
        <Text style={styles.unit}>{unit}</Text>
        {(item.operator || operator) && <Pressable accessibilityRole="button" accessibilityLabel={`${item.name} 범위 수정`} disabled={locked}
          onPress={() => setEditingBound(true)} style={styles.bound}><Text style={styles.body}>{bound || '범위 없음'}</Text></Pressable>}
      </View>
      {onRemove && <View style={styles.addedActions}>
        <Pressable testID={`move-up-${item.code}`} accessibilityRole="button" accessibilityLabel={`${item.name} 위로 이동`} disabled={!onMoveUp} onPress={onMoveUp} style={styles.smallAction}><Text style={[styles.removeText, !onMoveUp && { opacity: 0.4 }]}>위로</Text></Pressable>
        <Pressable testID={`move-down-${item.code}`} accessibilityRole="button" accessibilityLabel={`${item.name} 아래로 이동`} disabled={!onMoveDown} onPress={onMoveDown} style={styles.smallAction}><Text style={[styles.removeText, !onMoveDown && { opacity: 0.4 }]}>아래로</Text></Pressable>
        <Pressable testID={`remove-added-${item.code}`} accessibilityRole="button" accessibilityLabel={`${item.name} 추가 취소`} onPress={onRemove} style={styles.smallAction}><Text style={styles.removeText}>추가 취소</Text></Pressable>
      </View>}
      {item.printedValue && uncertain && <Text style={styles.hint}>읽은 값: {item.printedValue}</Text>}
      {status && item.state !== 'not_detected' && item.reviewReasons.length > 0 && <Text style={styles.hint}>{item.reviewReasons.join(' · ')}</Text>}
      {status === 'check' && onConfirm && <Pressable testID={`confirm-value-${item.code}`} accessibilityRole="button" accessibilityLabel={`${item.name} ${value} ${unit} 맞음`} onPress={onConfirm} style={styles.confirm}>
        <Text style={styles.editText}>{value} {unit} 맞음</Text>
      </Pressable>}
      {item.notices.map((notice, i) => <Text key={i} style={styles.hint}>{notice}</Text>)}
      {item.alternatives.map((choice, i) => (
        <Pressable key={i} accessibilityRole="button" accessibilityLabel={`${item.name} ${choice.value} ${choice.unit} 선택`}
          disabled={locked} onPress={() => onChange(choice.value)} style={[styles.choice, locked && { opacity: 0.5 }]}>
          <Text style={styles.body}>{choice.value} {choice.unit}{choice.label ? ` — ${choice.label}` : ''}</Text>
        </Pressable>
      ))}
      <Modal visible={editingBound} transparent animationType="fade" onRequestClose={() => setEditingBound(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.backdrop}><View style={styles.modal} accessibilityViewIsModal>
          <Text style={styles.title}>{item.name} 범위</Text>
          {['범위 없음', '미만', '이하', '초과', '이상'].map(label => <Pressable key={label} accessibilityRole="button"
            onPress={() => { onOperatorChange((Object.keys(boundNames) as Array<keyof typeof boundNames>).find(key => boundNames[key] === label)); setEditingBound(false); }} style={styles.choice}>
            <Text style={styles.body}>{label}</Text>
          </Pressable>)}
          <Pressable accessibilityRole="button" onPress={() => setEditingBound(false)} style={styles.choice}><Text style={styles.body}>닫기</Text></Pressable>
        </View></KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

/** Shown only after the product was really saved; failures and unknown results have no mark. */
function DoneMark() {
  return <Svg width={56} height={56} viewBox="0 0 56 56"><Circle cx={28} cy={28} r={28} fill={colors.primary} />
    <Path d="M17 29l8 8 15-17" fill="none" stroke={colors.background} strokeWidth={4.5} strokeLinecap="round" strokeLinejoin="round" /></Svg>;
}

function Option({ id, label, tag, onPress }: { id: string; label: string; tag?: string; onPress: () => void }) {
  return <Pressable testID={id} accessibilityRole="button" accessibilityLabel={tag ? `${label}, ${tag}` : label} onPress={onPress} style={({ pressed }) => [styles.option, pressed && { opacity: 0.7 }]}>
    <Text style={styles.optionText}>{label}</Text>
    {tag && <Text style={styles.tag}>{tag}</Text>}
    <Text accessible={false} style={styles.chevron}>›</Text>
  </Pressable>;
}

export function NutritionReview({ result, lines = [], entryMode = 'photo', food, onCancel, provenance, onSaved, initialRegistration }: { initialRegistration?: NutritionRegistration; onSaved?: (revision: number) => void; provenance?: NutritionRegistration['provenance']; food?: FmsFood; result: NutritionLabelResult; lines?: OcrLine[]; entryMode?: 'photo' | 'manual' | 'reference'; onCancel?: () => void }) {
  const [basisText, setBasisText] = useState(entryMode === 'manual' && !initialRegistration ? '총 내용량 당' : describeNutritionBasis(result.basis));
  // A public DB reference keeps its per-100g values. Only the total content and, for farm and
  // sea products, the whole/prepared state are asked; both are used later when calculating.
  const isReference = entryMode === 'reference';
  const referenceBasis = isReference ? readBasis(basisText, result.basis) : undefined;
  const referenceDetails = isReference && provenance ? publicFoodDetails(provenance) : {};
  const fixedPackage = isReference ? measuredFmsPackage(food?.unit, referenceBasis?.unit) : undefined;
  const [packageStatus, setPackageStatus] = useState<PackageStatus | undefined>(fixedPackage ? 'entered' : initialRegistration ? initialRegistration.packageStatus ?? 'entered' : undefined);
  const [preparation, setPreparation] = useState<Preparation | undefined>(initialRegistration?.preparation);
  const missingPackage = isReference && !!referenceBasis && !packageStatus;
  const missingPreparation = isReference && !!referenceBasis && !!referenceDetails.wastePercent && !preparation;
  const [question, setQuestion] = useState<'package' | 'preparation' | undefined>(missingPackage ? 'package' : missingPreparation ? 'preparation' : undefined);
  const [packageQuantity, setPackageQuantity] = useState(fixedPackage?.quantity ?? result.package?.quantity ?? (result.basis.type === 'total_package' ? result.basis.quantity : '') ?? '');
  const [packageUnit, setPackageUnit] = useState(fixedPackage?.unit ?? result.package?.unit ?? (result.basis.type === 'total_package' ? result.basis.unit : '') ?? 'g');
  const [editingBasis, setEditingBasis] = useState(false);
  const [draftBasis, setDraftBasis] = useState(basisText);
  const [draftQuantity, setDraftQuantity] = useState(packageQuantity);
  const [draftUnit, setDraftUnit] = useState(packageUnit);
  const [notice, setNotice] = useState<{ title: string; message: string; done?: boolean }>();
  // Photo results are read-only until the user presses 수정; manual entry starts from empty fields, so it stays editable.
  const [editingValues, setEditingValues] = useState(!!initialRegistration);
  const valuesLocked = isReference || (entryMode === 'photo' && !editingValues);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [manualValues, setManualValues] = useState<NutritionValue[]>([]);
  const unresolved = [...result.review.unmatched, ...result.review.ambiguous];
  const originalValues = orderNutritionValues(result, lines);
  const [valueDrafts, setValueDrafts] = useState<Record<string, string>>(() => Object.fromEntries(originalValues.map(item => [item.code ?? item.name, item.state === 'conflict' || item.alternatives.length ? '' : item.value ?? ''])));
  // Clearly read values stay protected until 수정; missing or uncertain ones can be typed, chosen or confirmed right away.
  const [openFields] = useState(() => new Set(originalValues.map(item => item.code ?? item.name).filter((key, i) => !valueDrafts[key] || originalValues[i].needsReview)));
  const isLocked = (item: NutritionValue) => valuesLocked && (isReference || !openFields.has(item.code ?? item.name));
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [rawTextOpen, setRawTextOpen] = useState(false);
  const client = useContext(FmsCloudContext);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false), mounted = useRef(true);
  const [savedRevision, setSavedRevision] = useState(food?.nutritionRevision ?? 0);
  const pendingSavedRevision = useRef<number | undefined>(undefined);
  const [basisConfirmed, setBasisConfirmed] = useState(!!initialRegistration || entryMode !== 'photo' || (!result.basis.needsReview && !result.basis.needsUnitWeight && !result.review.notes.some(note => /여러 기준|기준량이 여러 개/.test(note))));
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [operatorDrafts, setOperatorDrafts] = useState<Record<string, NutritionValue['operator']>>(() => Object.fromEntries(originalValues.map(item => [item.code ?? item.name, item.operator])));
  const [checkOpen, setCheckOpen] = useState(false);
  const basisInput = useRef<TextInput>(null);
  const openBasisAfterNotice = useRef(false);
  const action = initialRegistration ? '수정' : '등록';
  const showFailure = (message: string) => setNotice({ title: `${action}하지 못했습니다`, message });
  async function register(confirmed = false) {
    if (savingRef.current) return;
    pendingSavedRevision.current = undefined;
    if (entryMode === 'photo' && (!readBasis(basisText, result.basis) || !packageQuantity.trim())) {
      openBasisAfterNotice.current = true;
      showFailure('총 내용량과 영양정보 기준을 입력해 주세요.'); return;
    }
    // Never stop at a value the user already sees on screen: ask once, then save what is shown.
    if (!confirmed && (unchecked.length || blanks.length || !basisConfirmed)) { setCheckOpen(true); return; }
    const { normalized, normalizationError } = confirmed ? prepare(true) : prepared;
    if (!normalized || normalizationError) { showFailure(normalizationError || '총 내용량과 원본 기준량을 확인해 주세요.'); return; }
    if (confirmed) setBasisConfirmed(true);
    if (!food || !client) { showFailure('저장할 FMS 물품을 먼저 선택해 주세요.'); return; }
    savingRef.current = true; setSaving(true);
    try {
      const payload: NutritionRegistration = { ...normalized, origin: entryMode, fmsUnit: food.unit ?? '', provenance, ...(isReference && preparation ? { preparation } : {}),
        original: initialRegistration?.original ?? (entryMode === 'manual' ? undefined : { basis: result.basis, package: result.package, required: result.required, additional: result.additional }) };
      const revision = await client.saveNutrition(food, payload, savedRevision);
      if (mounted.current) { setSavedRevision(revision); pendingSavedRevision.current = revision; setNotice({ title: `${action} 완료`, message: food.name, done: true }); }
    } catch (error) {
      if (!mounted.current) return;
      if (error instanceof SaveResultUnknownError || !(error instanceof Error)) setNotice({ title: `${action} 결과를 확인하지 못했습니다`,
        message: `인터넷 연결을 확인하고 물품 목록을 새로고침해 ${initialRegistration ? '값이 바뀌었는지' : '‘등록 완료’로 바뀌었는지'} 확인해 주세요.` });
      else showFailure(error.message);
    } finally { savingRef.current = false; if (mounted.current) setSaving(false); }
  }
  function choosePackage(status: PackageStatus) {
    if (status === 'estimated' && referenceDetails.weight) { setPackageQuantity(referenceDetails.weight.quantity); setPackageUnit(referenceDetails.weight.unit); }
    else if (status !== packageStatus) { setPackageQuantity(''); setPackageUnit(sameDimension(referenceBasis?.unit, 'mL') ? 'mL' : 'g'); }
    setPackageStatus(status);
    setQuestion(missingPreparation ? 'preparation' : undefined);
  }
  function choosePreparation(state: Preparation['state']) {
    setPreparation({ state, wastePercent: referenceDetails.wastePercent ?? preparation?.wastePercent ?? '' });
    setQuestion(undefined);
  }
  function dismissQuestion() {
    setQuestion(undefined);
    if (missingPackage || missingPreparation) onCancel?.();
  }
  function closeRegistrationNotice() {
    setNotice(undefined);
    const revision = pendingSavedRevision.current;
    pendingSavedRevision.current = undefined;
    if (revision !== undefined) onSaved?.(revision);
    if (openBasisAfterNotice.current) { openBasisAfterNotice.current = false; editBasis(); }
  }
  const [rowOrder, setRowOrder] = useState(() => originalValues.map(item => item.code));
  const values = [...originalValues, ...manualValues].sort((a, b) => rowOrder.indexOf(a.code) - rowOrder.indexOf(b.code));
  const keyOf = (item: NutritionValue) => item.code ?? item.name;
  const draftOf = (item: NutritionValue) => (valueDrafts[keyOf(item)] ?? '').trim();
  const isChanged = (item: NutritionValue) => !!touched[keyOf(item)] || draftOf(item) !== (item.value ?? '');
  const statusOf = (item: NutritionValue): 'empty' | 'check' | undefined => entryMode !== 'photo' ? undefined
    : !draftOf(item) ? 'empty' : item.needsReview && !isChanged(item) ? 'check' : undefined;
  const confirmValue = (item: NutritionValue) => setTouched(previous => ({ ...previous, [keyOf(item)]: true }));
  // Editing a saved record does not ask again about fields that were left empty on purpose.
  const unchecked = values.filter(item => statusOf(item) === 'check'), blanks = initialRegistration ? [] : values.filter(item => statusOf(item) === 'empty');
  function prepare(confirmAll = false): { normalized?: NormalizedNutrition; normalizationError: string } {
    let normalized: NormalizedNutrition | undefined, normalizationError = '';
    const sourceValues = values.map(item => {
      const text = (valueDrafts[item.code ?? item.name] ?? '').trim();
      const operator = operatorDrafts[item.code ?? item.name];
      const valueChanged = isChanged(item) || (confirmAll && !!text && item.needsReview);
      return { ...item, operator, value: text || undefined,
        ...(valueChanged && text ? { needsReview: false, reviewReasons: [], alternatives: [] } : {}),
        state: text ? (operator ? 'bounded' : valueChanged || item.state === 'bounded' ? (/^0*(?:\.0*)?$/.test(text) ? 'explicit_zero' : 'exact') : item.state) : (item.state === 'exact' || item.state === 'explicit_zero' || item.state === 'bounded' ? 'not_detected' : item.state),
      } as NutritionValue;
    });
    try {
      const invalid = sourceValues.find(v => v.value !== undefined && !isNutritionNumber(v.value));
      if (invalid) throw Error(`${invalid.name}의 숫자를 확인해 주세요.`);
      if (!sourceValues.some(v => v.value !== undefined)) throw Error('함량을 입력해 주세요.');
      normalized = prepareNutritionRegistration({ package: { quantity: packageQuantity, unit: packageUnit }, basis: resolveNutritionBasis(basisText, result.basis),
        required: sourceValues.filter(v => result.required.some(r => r.code === v.code)),
        additional: sourceValues.filter(v => !result.required.some(r => r.code === v.code)) }, entryMode, packageStatus);
    } catch (error) { normalizationError = error instanceof Error ? error.message : '내용량과 원본 기준을 확인해 주세요.'; }
    return { normalized, normalizationError };
  }
  // Uncertain values are marked on their own rows, so this line reports only other problems.
  const prepared = prepare(), normalizationError = prepare(true).normalizationError;
  function moveNutrient(code: string | undefined, delta: number) {
    setRowOrder(previous => {
      const next = [...previous], index = next.indexOf(code), target = index + delta;
      if (index < 0 || target < 0 || target >= next.length) return previous;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }
  function removeNutrient(code: string | undefined) {
    setValueDrafts(previous => { const next = { ...previous }; delete next[code ?? '']; return next; });
    setManualValues(previous => previous.filter(item => item.code !== code));
    setRowOrder(previous => previous.filter(item => item !== code));
  }
  const selectedCodes = new Set(values.map(item => item.code).filter((code): code is string => !!code));
  function addNutrient(code: string) {
    const item = makeManualNutrient(code);
    if (!item || originalValues.some(value => value.code === code)) return;
    setManualValues(previous => previous.some(value => value.code === code) ? previous : [...previous, item]);
    setRowOrder(previous => previous.includes(code) ? previous : insertInLabelOrder(previous, code));
    setValueDrafts(previous => ({ ...previous, [code]: '' }));
    setEditingValues(true);
    setPickerOpen(false);
  }
  const multipleBases = result.review.notes.some(note => note.includes('여러 기준') || note.includes('기준량이 여러 개'));
  const readableBasis = !!readBasis(basisText, result.basis);
  const basisSummary = [readableBasis ? formatBasisText(basisText) : '', packageQuantity ? `${packageQuantity}${packageUnit}` : ''].filter(Boolean).join(' · ') || '없음';
  const basisStatus = !readableBasis || !packageQuantity.trim() ? '입력 필요' : !basisConfirmed ? '확인 필요' : undefined;
  const canApplyBasis = !!readBasis(draftBasis, result.basis) && !!draftUnit.trim() && isNutritionNumber(draftQuantity) && Number(draftQuantity) > 0;
  const draftReadable = !!readBasis(draftBasis, result.basis);
  function editBasis() {
    setDraftBasis(readableBasis ? basisText : ''); setDraftQuantity(packageQuantity); setDraftUnit(packageUnit); setEditingBasis(true);
  }
  return (
    <View testID="nutrition-review" pointerEvents={saving ? "none" : "auto"} style={styles.section}>
      <View testID="nutrition-info-card" style={styles.card}>
        {entryMode !== 'manual' && <View testID="photo-fms-food-summary"><Text style={styles.body}>{food ? `${food.name} · 바코드 ${food.barcode || '없음'}` : '영양정보를 입력할 식품'}</Text></View>}
        <View style={styles.summary}>
          <Text accessibilityRole="header" style={[styles.title, { flex: 1 }]}>영양정보{entryMode === 'manual' ? ' 입력' : entryMode === 'photo' && editingValues ? ' 수정' : ' 확인'}</Text>
          {entryMode === 'photo' && <Pressable testID="nutrition-edit-values" accessibilityRole="button" accessibilityLabel={editingValues ? '함량 수정 완료' : '함량 수정'} onPress={() => setEditingValues(!editingValues)}
            style={({ pressed }) => [styles.editButton, editingValues && styles.editButtonOn, pressed && { opacity: 0.8 }]}>
            <Text style={[styles.editButtonText, editingValues && styles.editButtonTextOn]}>{editingValues ? '완료' : '수정'}</Text>
          </Pressable>}
        </View>
        {entryMode === 'photo' ? <Pressable testID="nutrition-edit-basis" accessibilityRole="button" accessibilityLabel={`영양정보 기준 ${basisSummary}${basisStatus ? `, ${basisStatus}` : ''}, 변경`} onPress={editBasis}
          style={({ pressed }) => [styles.basisRow, basisStatus && styles.basisRowAttention, pressed && { opacity: 0.8 }]}>
          <View style={{ flex: 1, gap: 2 }}>
            <View style={styles.metaValueLine}>
              <Text style={styles.hint}>기준</Text>
              {basisStatus && <Text testID="nutrition-basis-status" style={styles.statusTag}>{basisStatus}</Text>}
            </View>
            <Text testID="nutrition-basis-summary" style={styles.basisValue}>{basisSummary}</Text>
          </View>
          <Text style={styles.editText}>변경 ›</Text>
        </Pressable> : isReference ? <View style={styles.manualFields}>
          {packageStatus === 'entered' && !fixedPackage ? <>
            <View style={styles.metaLine}>
              <Text style={styles.body}>1{food?.unit || '개'}당 총 내용량</Text>
              <Pressable testID="reference-package-change" accessibilityRole="button" accessibilityLabel="총 내용량 다른 방법" onPress={() => setQuestion('package')} style={styles.metaAction}><Text style={styles.editText}>다른 방법</Text></Pressable>
            </View>
            <View style={styles.quantityLine}>
              <QuantityInput testID="manual-package-quantity" accessibilityLabel="총 내용량" value={packageQuantity}
                onChangeText={setPackageQuantity} style={styles.input} />
              <UnitPicker id="manual-package-unit" value={packageUnit} onChange={setPackageUnit} />
            </View>
          </> : packageStatus ? <View style={styles.metaLine}>
            <View style={styles.metaText}>
              <Text style={styles.hint}>{fixedPackage ? '총 내용량' : `1${food?.unit || '개'}당 총 내용량`}</Text>
              <View style={styles.metaValueLine}>
                <Text testID="reference-package-value" style={styles.metaValue}>{packageStatus === 'unknown' ? '미확인' : `${packageQuantity}${packageUnit}`}</Text>
                {packageStatus === 'estimated' && <Text style={styles.tag}>추정</Text>}
              </View>
            </View>
            {!fixedPackage && <Pressable testID="reference-package-change" accessibilityRole="button" accessibilityLabel="총 내용량 변경" onPress={() => setQuestion('package')} style={styles.metaAction}><Text style={styles.editText}>변경</Text></Pressable>}
          </View> : null}
          {preparation && <View style={styles.metaLine}>
            <View style={styles.metaText}>
              <Text style={styles.hint}>상태</Text>
              <View style={styles.metaValueLine}>
                <Text testID="reference-preparation-value" style={styles.metaValue}>{preparation.state === 'whole' ? '통째로' : '손질된 것'}</Text>
                {preparation.state === 'whole' && <Text style={styles.hint}>버리는 부분 {preparation.wastePercent}%</Text>}
              </View>
            </View>
            <Pressable testID="reference-preparation-change" accessibilityRole="button" accessibilityLabel="물품 상태 변경" onPress={() => setQuestion('preparation')} style={styles.metaAction}><Text style={styles.editText}>변경</Text></Pressable>
          </View>}
          <Text testID="reference-basis" accessibilityRole="header" style={styles.basisTitle}>{preparation ? '먹는 부분 ' : ''}{basisText} 영양정보</Text>
        </View> : <View style={styles.manualFields}>
          <Text style={styles.body}>1{food?.unit || '개'}당 총 내용량</Text>
          <View style={styles.quantityLine}>
            <QuantityInput testID="manual-package-quantity" accessibilityLabel="총 내용량" value={packageQuantity}
              onChangeText={setPackageQuantity} style={styles.input} />
            <UnitPicker id="manual-package-unit" value={packageUnit} onChange={setPackageUnit} />
          </View>
          <Text style={styles.body}>영양정보 기준</Text>
          <View style={styles.basisOptions}>{[['총 내용량 당', 'total'], ['100g 당', '100g'], ['100mL 당', '100ml'], ['직접 입력', 'custom']].map(([label, id]) => {
            const custom = id === 'custom', selected = custom ? !basisPresets.includes(formatBasisText(basisText)) : formatBasisText(basisText) === label;
            return <Pressable key={id} testID={`basis-${id}`} accessibilityRole="button" accessibilityState={{ selected }}
              onPress={() => { if (!custom) setBasisText(label); else { if (!selected) setBasisText(''); basisInput.current?.focus(); } }} style={[styles.choice, selected && styles.editButtonOn]}>
              <Text style={[styles.editText, selected && styles.editButtonTextOn]}>{label}</Text>
            </Pressable>;
          })}</View>
          <TextInput ref={basisInput} placeholderTextColor={colors.placeholder} testID="manual-basis-text" accessibilityLabel="영양정보 기준" value={basisText} onChangeText={setBasisText}
            placeholder="예: 60g 당, 1봉(40g) 당" style={styles.basisInput} />
        </View>}
        {entryMode === 'photo' && result.review.tilted && <Text testID="nutrition-tilt-warning" style={styles.hint}>이름과 함량의 줄이 맞지 않아 비워 두었습니다. 표를 평평하게 펴고 다시 촬영해 주세요.</Text>}
        {multipleBases && <Text style={styles.hint}>사진에 기준량이 여러 개 있습니다. 사용할 열 하나와 각 함량을 확인해 주세요.</Text>}
        {normalizationError !== '' && !(isReference && referenceBasis && !(packageStatus && (packageStatus !== 'entered' || packageQuantity.trim()))) && <Text testID="nutrition-normalization-error" style={styles.hint}>{normalizationError}</Text>}
        {(isReference ? inLabelOrder([...result.required, ...(previewExpanded ? result.additional : [])]) : values).map((item, i, shown) => <ValueRow part={isPartOfAbove(shown, i)} key={item.code ?? i} item={item} id={`nutrition-value-${item.code}`} value={valueDrafts[item.code ?? item.name] ?? ''} locked={isLocked(item)} status={statusOf(item)} onConfirm={() => confirmValue(item)}
          operator={operatorDrafts[item.code ?? item.name]} onOperatorChange={operator => setOperatorDrafts(previous => ({ ...previous, [item.code ?? item.name]: operator }))}
          onChange={value => { setTouched(previous => ({ ...previous, [item.code ?? item.name]: true })); setValueDrafts(previous => ({ ...previous, [item.code ?? item.name]: value })); }}
          onRemove={entryMode !== 'reference' && manualValues.some(value => value.code === item.code) ? () => removeNutrient(item.code) : undefined}
          onMoveUp={i > 0 ? () => moveNutrient(item.code, -1) : undefined}
          onMoveDown={i < values.length - 1 ? () => moveNutrient(item.code, 1) : undefined} />)}
        {isReference && result.additional.length > 0 && <Pressable accessibilityRole="button" onPress={() => setPreviewExpanded(!previewExpanded)} style={styles.edit}><Text style={styles.editText}>{previewExpanded ? '추가 성분 접기' : `추가 성분 ${result.additional.length}개 보기`}</Text></Pressable>}
        {entryMode !== 'reference' && <Pressable testID="add-nutrient" accessibilityRole="button" accessibilityLabel="영양성분 추가" onPress={() => setPickerOpen(true)} style={styles.addNutrient}>
          <Text style={styles.editText}>＋ 영양성분 추가</Text>
        </Pressable>}
        {entryMode === 'reference' && provenance && <View style={styles.attribution} testID="public-food-attribution">
          <Text style={styles.hint}>참고 식품: {provenance.name}</Text>
          <Text style={styles.hint}>출처: {provenance.publisher} · {provenance.title} · {provenance.version}</Text>
        </View>}
        {entryMode === 'photo' && lines.length > 0 && <View>
          <Pressable testID="toggle-raw-text" accessibilityRole="button" accessibilityState={{ expanded: rawTextOpen }} onPress={() => setRawTextOpen(!rawTextOpen)} style={styles.edit}>
            <Text style={styles.editText}>{rawTextOpen ? '읽은 글자 접기' : '읽은 글자 보기'}</Text>
          </Pressable>
          {rawTextOpen && <Text testID="raw-ocr-text" selectable style={styles.hint}>{lines.map(line => line.text).join('\n')}</Text>}
        </View>}
        {unresolved.length > 0 && <><Text style={styles.subtitle}>이름을 알 수 없는 값</Text>
          <Text style={styles.hint}>필요한 성분이면 ‘영양성분 추가’로 넣어 주세요.</Text></>}
        {unresolved.map((item, i) => <Text key={i} style={styles.body}>{item.printedName ?? item.name} · {item.printedValue ?? '값 확인 필요'}</Text>)}
      </View>
      <View style={styles.registration}>
        <Pressable testID="register-nutrition" accessibilityRole="button" accessibilityLabel={initialRegistration ? '저장' : '등록'}
          disabled={saving} onPress={() => register()} style={({ pressed }) => [styles.register, pressed && { opacity: 0.8 }]}>
          <Text style={styles.registerText}>{saving ? '저장 중…' : initialRegistration ? '저장' : '등록'}</Text>
        </Pressable>
        {onCancel && <Pressable testID="cancel-nutrition" accessibilityRole="button" accessibilityLabel="취소"
          onPress={onCancel} style={({ pressed }) => [styles.cancel, pressed && { opacity: 0.8 }]}>
          <Text style={styles.cancelText}>취소</Text>
        </Pressable>}
        {!isReference && <Text style={styles.registrationHint}>영양성분표의 기준과 함량을 확인한 후 등록해 주세요.</Text>}
      </View>
      {pickerOpen && <NutrientPicker selectedCodes={selectedCodes} onSelect={addNutrient} onClose={() => setPickerOpen(false)} />}
      <Modal visible={!!question} transparent animationType="fade" onRequestClose={dismissQuestion}>
        <View style={styles.backdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={dismissQuestion} accessible={false} />
          <View style={styles.modal} accessibilityViewIsModal testID="reference-question">
            <Text accessibilityRole="header" style={styles.title}>{question === 'preparation' ? '어떤 상태의 물품인가요?' : '총 내용량을 알고 있나요?'}</Text>
            {question === 'preparation' ? <>
              <Option id="preparation-option-whole" label="통째로" onPress={() => choosePreparation('whole')} />
              <Option id="preparation-option-prepared" label="손질된 것" onPress={() => choosePreparation('prepared')} />
            </> : <>
              <Option id="package-option-entered" label="직접 입력" onPress={() => choosePackage('entered')} />
              {referenceDetails.weight && <Option id="package-option-estimated" label={`자료의 중량 ${referenceDetails.weight.quantity}${referenceDetails.weight.unit}`} tag="추정" onPress={() => choosePackage('estimated')} />}
              <Option id="package-option-unknown" label="모름" onPress={() => choosePackage('unknown')} />
            </>}
          </View>
        </View>
      </Modal>
      <Modal visible={editingBasis} transparent animationType="fade" onRequestClose={() => setEditingBasis(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.backdrop}><View style={styles.modal} accessibilityViewIsModal testID="nutrition-basis-editor">
          <Text accessibilityRole="header" style={styles.title}>기준 변경</Text>
          <Text style={styles.body}>1{food?.unit || '개'}당 총 내용량</Text>
          <View style={styles.quantityLine}>
            <QuantityInput testID="nutrition-package-quantity" accessibilityLabel="총 내용량" value={draftQuantity}
              onChangeText={setDraftQuantity} style={styles.input} />
            <UnitPicker id="nutrition-package-unit" value={draftUnit} onChange={setDraftUnit} />
          </View>
          <Text style={styles.body}>영양정보 기준</Text>
          <TextInput placeholderTextColor={colors.placeholder} testID="nutrition-basis-text" accessibilityLabel="영양정보 기준" value={draftBasis} onChangeText={setDraftBasis}
            placeholder="예: 60g 당, 1봉(40g) 당" style={styles.basisInput} />
          {!!draftBasis.trim() && !draftReadable && <Text testID="nutrition-basis-hint" style={styles.hint}>‘총 내용량 당’이나 ‘60g 당’처럼 입력해 주세요.</Text>}
          <View style={styles.checkActions}>
            <Pressable testID="nutrition-basis-cancel" accessibilityRole="button" accessibilityLabel="기준 수정 취소" onPress={() => setEditingBasis(false)} style={({ pressed }) => [styles.dialogMain, styles.dialogSecond, styles.dialogHalf, pressed && { opacity: 0.8 }]}><Text style={styles.dialogSecondText}>취소</Text></Pressable>
            <Pressable testID="nutrition-basis-apply" accessibilityRole="button" accessibilityLabel="기준 수정 적용"
              disabled={!canApplyBasis}
              onPress={() => { setBasisText(draftBasis.trim()); setPackageQuantity(draftQuantity); setPackageUnit(draftUnit.trim()); setBasisConfirmed(true); setEditingBasis(false); }} style={({ pressed }) => [styles.dialogMain, styles.dialogHalf, !canApplyBasis && { opacity: 0.4 }, pressed && { opacity: 0.8 }]}>
              <Text style={styles.dialogMainText}>적용</Text>
            </Pressable>
          </View>
        </View></KeyboardAvoidingView>
      </Modal>
      <Modal visible={checkOpen} transparent animationType="fade" onRequestClose={() => setCheckOpen(false)}>
        <View style={styles.backdrop}><View style={styles.modal} accessibilityViewIsModal testID="nutrition-check-dialog">
          <Text accessibilityRole="header" style={[styles.title, styles.centered]}>{action} 전 확인</Text>
          {(unchecked.length > 0 || !basisConfirmed) && <View style={styles.checkGroup}>
            <Text style={styles.body}>포장지와 비교해 주세요.</Text>
            {!basisConfirmed && <Text style={styles.checkItem}>기준: {formatBasisText(basisText)}{packageQuantity ? ` (총 내용량 ${packageQuantity}${packageUnit})` : ''}</Text>}
            {unchecked.map(item => <Text key={keyOf(item)} style={styles.checkItem}>{item.name} {draftOf(item)} {item.unit}</Text>)}
          </View>}
          {blanks.length > 0 && <View style={styles.checkGroup}>
            <Text style={styles.body}>포장지에 있으면 입력해 주세요.</Text>
            <Text style={styles.checkItem}>{blanks.map(item => item.name).join(', ')}</Text>
          </View>}
          <View style={styles.checkActions}>
            <Pressable testID="nutrition-check-back" accessibilityRole="button" onPress={() => setCheckOpen(false)} style={({ pressed }) => [styles.dialogMain, styles.dialogSecond, styles.dialogHalf, pressed && { opacity: 0.8 }]}><Text style={styles.dialogSecondText}>돌아가기</Text></Pressable>
            <Pressable testID="nutrition-check-register" accessibilityRole="button" onPress={() => { setCheckOpen(false); return register(true); }} style={({ pressed }) => [styles.dialogMain, styles.dialogHalf, pressed && { opacity: 0.8 }]}><Text style={styles.dialogMainText}>{initialRegistration ? '이대로 저장' : '이대로 등록'}</Text></Pressable>
          </View>
        </View></View>
      </Modal>
      <Modal visible={!!notice} transparent animationType="fade" onRequestClose={closeRegistrationNotice}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.backdrop}><View style={styles.modal} accessibilityViewIsModal testID="nutrition-register-notice">
          {notice?.done && <View testID="nutrition-done-mark" style={styles.doneMark} accessible={false}><DoneMark /></View>}
          <Text accessibilityRole="header" testID="nutrition-registration-title" style={[styles.title, styles.centered]}>{notice?.title}</Text>
          <Text testID="nutrition-registration-message" style={[styles.body, styles.centered]}>{notice?.message}</Text>
          <Pressable testID="nutrition-register-close" accessibilityRole="button" accessibilityLabel="확인" onPress={closeRegistrationNotice} style={({ pressed }) => [styles.dialogMain, pressed && { opacity: 0.8 }]}><Text style={styles.dialogMainText}>확인</Text></Pressable>
        </View></KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 20 },
  attribution: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.cardBorder, paddingTop: 12, gap: 4 },
  manualFields: { gap: 8 },
  metaLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  metaText: { flexShrink: 1, gap: 2 },
  metaValueLine: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  metaValue: { color: colors.text, fontSize: 18, lineHeight: 26, fontWeight: '700' },
  metaAction: { minHeight: 44, justifyContent: 'center', paddingLeft: 10 },
  tag: { borderWidth: 1, borderColor: colors.inputBorder, borderRadius: 4, paddingHorizontal: 8, color: colors.accentText, fontSize: 14, lineHeight: 20, fontWeight: '600' },
  basisTitle: { borderTopWidth: 1.5, borderTopColor: colors.ink, paddingTop: 12, marginTop: 4, color: colors.text, fontSize: 18, fontWeight: '700' },
  option: { minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: colors.inputBorder, borderRadius: radius.control, paddingHorizontal: 16, paddingVertical: 10 },
  optionText: { flexShrink: 1, color: colors.text, fontSize: 17, lineHeight: 25, fontWeight: '700' },
  chevron: { marginLeft: 'auto', color: '#A0A6B2', fontSize: 24, fontWeight: '300' },
  basisOptions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  card: { borderRadius: radius.card, borderWidth: 1, borderColor: colors.cardBorder, backgroundColor: colors.cardTop, padding: 18, gap: 12 },
  title: { color: colors.text, fontSize: 21, fontWeight: '700' },
  subtitle: { color: colors.text, fontSize: 18, fontWeight: '700', marginTop: 8 },
  body: { color: colors.text, fontSize: 16, lineHeight: 25 },
  hint: { color: colors.body, fontSize: 14, lineHeight: 22 },
  summary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  edit: { minHeight: 44, paddingHorizontal: 10, justifyContent: 'center' },
  editButton: { minHeight: 44, minWidth: 64, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.primary, borderRadius: radius.control },
  editButtonOn: { backgroundColor: colors.primary },
  editButtonText: { color: colors.primary, fontSize: 16, fontWeight: '700' },
  editButtonTextOn: { color: colors.background },
  basisRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56, borderWidth: 1, borderColor: colors.cardBorder, borderRadius: radius.card, paddingHorizontal: 14, paddingVertical: 10 },
  basisRowAttention: { borderColor: colors.ink, borderWidth: 1.5 },
  basisValue: { color: colors.text, fontSize: 17, lineHeight: 25, fontWeight: '700' },
  editText: { color: colors.primary, fontSize: 16, fontWeight: '600' },
  valueRow: { borderTopWidth: 1, borderTopColor: colors.cardBorder, paddingTop: 14, paddingBottom: 4, gap: 6 },
  quantityLine: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'nowrap' },
  valueLine: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  nameLine: { flexGrow: 1, flexBasis: 90, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  nameText: { color: colors.text, fontSize: 17, fontWeight: '600' },
  partLine: { paddingLeft: 16 },
  partText: { fontWeight: '400' },
  statusTag: { borderWidth: 1, borderColor: colors.ink, borderRadius: 4, paddingHorizontal: 8, color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: '700' },
  inputAttention: { borderColor: colors.ink, borderWidth: 1.5, backgroundColor: colors.background },
  confirm: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center', borderWidth: 1, borderColor: colors.inputBorder, borderRadius: radius.control, paddingHorizontal: 14 },
  checkGroup: { gap: 4 },
  checkItem: { color: colors.text, fontSize: 17, lineHeight: 26, fontWeight: '700' },
  checkActions: { flexDirection: 'row', gap: 10, marginTop: 4 },
  centered: { textAlign: 'center' },
  doneMark: { alignItems: 'center' },
  dialogMain: { minHeight: 52, marginTop: 4, borderRadius: radius.control, borderWidth: 1, borderColor: colors.primary, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  dialogMainText: { color: colors.background, fontSize: 17, fontWeight: '700' },
  dialogSecond: { backgroundColor: colors.background },
  dialogSecondText: { color: colors.primary, fontSize: 17, fontWeight: '700' },
  dialogHalf: { flex: 1, marginTop: 0 },
  input: { minWidth: 76, maxWidth: 130, minHeight: 46, padding: 10, color: colors.text, fontSize: 18, borderColor: colors.inputBorder, borderWidth: 1, borderRadius: radius.control, backgroundColor: colors.background, textAlign: 'right' },
  inputLocked: { backgroundColor: 'transparent', borderColor: 'transparent' },
  unit: { color: colors.text, fontSize: 16, minWidth: 28 },
  bound: { minHeight: 44, justifyContent: 'center' },
  choice: { borderWidth: 1, borderColor: colors.cardBorder, borderRadius: 8, padding: 10 },
  addNutrient: { minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: radius.control, borderWidth: 1, borderColor: colors.cardBorder, marginTop: 8 },
  addedActions: { flexDirection: 'row', alignSelf: 'flex-end', gap: 12 },
  smallAction: { minHeight: 44, justifyContent: 'center' },
  removeText: { color: colors.body, fontSize: 14 },
  registration: { gap: 10 },
  register: { minHeight: 56, borderRadius: radius.control, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  registerText: { color: colors.background, fontSize: 20, fontWeight: '700' },
  cancel: { minHeight: 56, borderRadius: radius.control, borderWidth: 1, borderColor: colors.primary, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center' },
  cancelText: { color: colors.primary, fontSize: 20, fontWeight: '700' },
  registrationHint: { color: colors.body, textAlign: 'center', fontSize: 14, lineHeight: 22 },
  backdrop: { flex: 1, backgroundColor: 'rgba(31,40,65,0.25)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  modal: { width: '100%', maxWidth: 420, borderRadius: radius.dialog, backgroundColor: colors.background, padding: 24, gap: 14 },
  basisInput: { minHeight: 48, borderWidth: 1, borderColor: colors.inputBorder, borderRadius: radius.control, padding: 10, color: colors.text, fontSize: 17 },
});


