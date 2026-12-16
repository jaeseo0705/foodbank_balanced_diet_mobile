import { useCallback, useEffect, useMemo, useState } from 'react';
import { BackHandler, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BackIcon } from '../components/TaskIcons';
import { NutritionReview } from '../components/NutritionReview';
import type { FmsFood } from '../lib/nutritionValidation';
import { canEditNutrition, preparationLabel, readRegisteredNutrition, registeredBasisLabel, registeredPackageLabel, registeredDateLabel, registeredNutritionForEditing, registeredProvenance, registeredValueLabel, registrationKind } from '../lib/registeredNutrition';
import { inLabelOrder, isPartOfAbove } from '../lib/nutritionReview';
import { colors, radius } from '../theme';

export function RegisteredNutritionScreen({ food, onBack, onSaved, onRestart, startEditing = false }: { food: FmsFood; onBack: () => void; onSaved: (revision: number) => void; onRestart?: () => void; startEditing?: boolean }) {
  const canEdit = canEditNutrition(food);
  const [editing, setEditing] = useState(startEditing && canEdit), [expanded, setExpanded] = useState(false);
  const saved = useMemo(() => readRegisteredNutrition(food.nutrition), [food.nutrition]);
  const result = useMemo(() => saved ? registeredNutritionForEditing(saved) : undefined, [saved]);
  const unitChanged = !!saved && saved.fmsUnit !== food.unit;
  const excluded = food.nutritionRegistrationMode === 'mixed';
  // Opened with 수정 on the product list, the editor returns straight to that list.
  const back = useCallback(() => { if (editing && !startEditing) setEditing(false); else onBack(); }, [editing, startEditing, onBack]);
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { back(); return true; });
    return () => subscription.remove();
  }, [back]);
  const provenance = saved ? registeredProvenance(saved) : undefined;

  return <SafeAreaView testID="section-screen" style={styles.screen}>
    <ScrollView testID={editing ? 'registered-nutrition-editor' : 'registered-nutrition-detail'} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={styles.scroll}>
      <View style={styles.content}>
        <View style={styles.header}>
          <Pressable testID="back-button" accessibilityRole="button" accessibilityLabel="뒤로" onPress={back} style={styles.back}><BackIcon /></Pressable>
          <Text accessibilityRole="header" style={styles.title}>{editing ? '영양정보 수정' : '영양정보'}</Text>
          {!editing && canEdit ? <Pressable testID="registered-nutrition-edit" accessibilityRole="button" accessibilityLabel="영양정보 수정" onPress={() => setEditing(true)} style={styles.back}><Text style={styles.link}>수정</Text></Pressable> : <View style={styles.back} />}
        </View>
        {(!editing || saved?.origin === 'manual') && <View style={styles.product}>
          <Text style={styles.name}>{food.name}</Text>
          <Text style={styles.body}>바코드 {food.barcode || '없음'}</Text>
        </View>}
        {!saved ? <Text testID="registered-nutrition-invalid" accessibilityRole="alert" style={styles.body}>저장된 영양정보 형식을 확인하지 못했습니다. 새로고침한 뒤 다시 확인해 주세요.</Text> : editing && result ? (
          <>
            <NutritionReview key={food.nutritionRevision} food={food} result={result} initialRegistration={saved} entryMode={saved.origin} provenance={saved.provenance} onCancel={back} onSaved={onSaved} />
            {onRestart && <Pressable testID="registered-nutrition-restart" accessibilityRole="button" accessibilityLabel="처음부터 다시 등록" onPress={onRestart} style={styles.restart}><Text style={styles.restartText}>처음부터 다시 등록</Text></Pressable>}
          </>
        ) : <>
          <View style={styles.summary}>
            <Text testID="registered-nutrition-package" style={styles.body}>총 내용량 {registeredPackageLabel(saved)}</Text>
            {saved.preparation && <Text testID="registered-nutrition-preparation" style={styles.body}>상태 {preparationLabel(saved.preparation)}</Text>}
          </View>
          <View style={styles.card}>
            <Text testID="registered-nutrition-basis" accessibilityRole="header" style={styles.subtitle}>{registeredBasisLabel(saved)}</Text>
            {inLabelOrder([...saved.required, ...(expanded ? saved.additional : [])]).map((item, index, shown) => <View testID={`registered-nutrient-${item.code ?? index}`} key={`${item.code ?? item.name}:${index}`} style={styles.row}>
              <Text testID={`registered-name-${item.code ?? index}`} style={[styles.nutrient, isPartOfAbove(shown, index) && styles.nutrientPart]}>{item.name}</Text>
              <Text testID={`registered-value-${item.code ?? index}`} style={styles.value}>{registeredValueLabel(item)}</Text>
            </View>)}
            {saved.additional.length > 0 && <Pressable testID="registered-nutrition-additional" accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded(value => !value)} style={styles.action}>
              <Text style={styles.link}>{expanded ? '추가 성분 접기' : '추가 성분 보기'}</Text>
            </Pressable>}
          </View>
          <View style={styles.metadata}>
            <View style={styles.metadataRow}>
              <Text testID="registered-nutrition-kind-label" style={styles.body}>등록 구분</Text>
              <Text testID="registered-nutrition-kind" style={[styles.body, styles.metadataValue]}>{registrationKind(saved)}</Text>
            </View>
            <View style={styles.metadataRow}>
              <Text testID="registered-nutrition-date-label" style={styles.body}>최근 저장</Text>
              <Text testID="registered-nutrition-date" style={[styles.body, styles.metadataValue]}>{registeredDateLabel(saved.savedAt)}</Text>
            </View>
          </View>
          {saved.origin === 'reference' && <View testID="registered-nutrition-attribution" style={styles.metadata}>
            <Text style={styles.body}>참고 식품  {provenance?.name ?? '확인 필요'}</Text>
            <Text style={styles.body}>출처  {provenance?.publisher ?? '확인 필요'}</Text>
            <Text style={styles.body}>자료명  {provenance?.title ?? '확인 필요'}</Text>
            <Text style={styles.body}>자료 버전  {provenance?.version ?? '확인 필요'}</Text>
          </View>}
          {excluded && <Text testID="registered-nutrition-excluded" style={styles.body}>영양정보 등록에서 제외한 물품입니다.</Text>}
          {unitChanged && <Text testID="registered-nutrition-unit-changed" accessibilityRole="alert" style={styles.body}>물품의 기준단위가 변경됐습니다. 등록 화면에서 다시 등록해 주세요.</Text>}
        </>}
      </View>
    </ScrollView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  scroll: { flexGrow: 1, alignItems: 'center', paddingBottom: 40 },
  content: { width: '100%', maxWidth: 460, paddingHorizontal: 24, paddingTop: 24, gap: 16 },
  header: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  back: { width: 44, minHeight: 44, justifyContent: 'center' },
  title: { flex: 1, color: colors.text, textAlign: 'center', fontSize: 23, fontWeight: '700' },
  product: { gap: 6 },
  summary: { gap: 2 },
  restart: { minHeight: 44, alignSelf: 'center', justifyContent: 'center' },
  restartText: { color: colors.accentText, fontSize: 15, fontWeight: '600', textDecorationLine: 'underline' },
  name: { color: colors.text, fontSize: 18, fontWeight: '700' },
  body: { color: colors.body, fontSize: 15, lineHeight: 23 },
  card: { borderRadius: radius.card, borderWidth: 1, borderColor: colors.cardBorder, backgroundColor: colors.cardTop, padding: 18, gap: 12 },
  subtitle: { color: colors.text, fontSize: 18, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16, borderTopWidth: 1, borderTopColor: colors.cardBorder, paddingTop: 14, paddingBottom: 4 },
  nutrientPart: { paddingLeft: 16, fontWeight: '400' },
  nutrient: { flex: 1, color: colors.text, fontSize: 17, fontWeight: '600' },
  value: { flexShrink: 1, color: colors.text, fontSize: 17, textAlign: 'right' },
  action: { minHeight: 44, justifyContent: 'center' },
  link: { color: colors.primary, fontSize: 16, fontWeight: '600' },
  metadata: { gap: 6, borderTopWidth: 1, borderTopColor: colors.divider, paddingTop: 12 },
  metadataRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 16 },
  metadataValue: { flexShrink: 1, color: colors.text, fontWeight: '600', textAlign: 'right' },
});
