import { useCallback, useEffect, useRef, useState } from 'react';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { ActivityIndicator, BackHandler, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Frame, planStyles as shared, Primary, Secondary, StockStatus } from '../components/PlanParts';
import { useFmsCloud } from '../context/FmsCloudContext';
import { planDay, type DistributionPlan } from '../lib/distributionPlan';
import type { MealOutgoing, MealPlan } from '../lib/mealSuggestion';
import { mealPlanHtml } from '../lib/mealPrint';
import type { Recipient } from '../lib/receivedItems';
import { colors, radius } from '../theme';

const message = (reason: unknown) => reason instanceof Error ? reason.message : '처리하지 못했습니다. 다시 시도해 주세요.';

// Step 3 of 맞춤 식단. Staff first see exactly what will be sent to the AI, then ask for meals.
export function MealSuggestionScreen({ plan, recipient, nutrition, onBack }: { plan: DistributionPlan; recipient: Recipient; nutrition: Record<string, Record<string, number>>; onBack: () => void }) {
  const client = useFmsCloud();
  const [outgoing, setOutgoing] = useState<MealOutgoing>(), [result, setResult] = useState<MealPlan>();
  const [loadError, setLoadError] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const active = useRef(true), sequence = useRef(0);
  const preview = useCallback(async () => {
    const current = ++sequence.current; setLoadError(''); setOutgoing(undefined);
    try { const reply = await client.mealSuggestion('preview', plan.id, recipient.id, nutrition); if (active.current && current === sequence.current) setOutgoing(reply.outgoing); }
    catch (reason) { if (active.current && current === sequence.current) setLoadError(message(reason)); }
  }, [client, plan.id, recipient.id, nutrition]);
  useEffect(() => { active.current = true; void preview(); return () => { active.current = false; sequence.current++; }; }, [preview]);
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { if (!busy) onBack(); return true; });
    return () => subscription.remove();
  }, [busy, onBack]);
  // A4 PDF with large letters, handed to the phone's share sheet (save to Files, print, send).
  async function savePdf() {
    if (busy || !result) return;
    setBusy(true); setError('');
    try {
      const file = await Print.printToFileAsync({ html: mealPlanHtml(result, recipient.name, planDay(plan.date)) });
      if (!(await Sharing.isAvailableAsync())) throw Error('이 기기에서는 PDF를 공유할 수 없습니다.');
      await Sharing.shareAsync(file.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: '식단 PDF 저장' });
    } catch (reason) { if (active.current) setError(message(reason)); }
    finally { if (active.current) setBusy(false); }
  }
  async function suggest() {
    if (busy) return;
    setBusy(true); setError('');
    try { const reply = await client.mealSuggestion('suggest', plan.id, recipient.id, nutrition); if (active.current) { setOutgoing(reply.outgoing); setResult(reply.plan); } }
    catch (reason) { if (active.current) setError(message(reason)); }
    finally { if (active.current) setBusy(false); }
  }
  const bottom = !outgoing ? null : result ? <>{!!error && <Text testID="meal-suggest-error" accessibilityRole="alert" style={shared.error}>{error}</Text>}
      <Primary testID="meal-pdf" label={busy ? '처리 중…' : 'PDF로 저장'} disabled={busy} onPress={() => { void savePdf(); }} />
      <Secondary testID="meal-suggest-again" label="다시 추천" disabled={busy} onPress={() => { void suggest(); }} /></>
    : <>{!!error && <Text testID="meal-suggest-error" accessibilityRole="alert" style={shared.error}>{error}</Text>}
      <Primary testID="meal-suggest" label={busy ? '식단을 만드는 중… (최대 1분)' : '이 내용으로 식단 추천'} disabled={busy} onPress={() => { void suggest(); }} /></>;
  return <Frame title={result ? '이렇게 먹으면 좋아요' : '식단 추천'} onBack={() => { if (!busy) onBack(); }} testID="meal-suggestion-screen" bottom={bottom}>
    {!outgoing ? <StockStatus error={loadError} onRetry={() => { void preview(); }} /> :
    <ScrollView contentContainerStyle={shared.scroll}>
      <View><Text style={styles.person}>{recipient.name}</Text><Text style={shared.body}>{planDay(plan.date)} 배분안</Text></View>
      {busy && !result && <View style={styles.waiting}><ActivityIndicator color={colors.primary} /><Text style={shared.body}>AI가 식단을 만들고 있습니다.</Text></View>}
      {/* Shown to the person, many of them older: the same order and large letters as the printed page. */}
      {result && <View testID="meal-suggest-result" style={styles.result}>
        <Text lineBreakStrategyIOS="hangul-word" style={[big.sub, styles.count]}>받은 식품으로 {result.days.length}일 식단{result.leftovers.length ? ` · 남는 것: ${result.leftovers.join(', ')}` : ''}</Text>
        <View testID="meal-table" style={styles.table}>
          {[['', '아침', '점심', '저녁'], ...result.days.map((day, i) => [`${i + 1}일`, ...['아침', '점심', '저녁'].map(time => day.meals.find(meal => meal.time === time)?.short ?? '')])].map((row, r) =>
            <View key={r} style={styles.tableRow}>{row.map((text, c) => <Text key={c} style={[big.cell, c === 0 && styles.firstCell, (r === 0 || c === 0) && styles.headCell]}>{text}</Text>)}</View>)}
        </View>
        {!!result.cautions.length && <View style={styles.cautions}><Text style={big.day}>주의할 점</Text>{result.cautions.map((c, i) => <View key={i}><Text lineBreakStrategyIOS="hangul-word" style={[big.body, styles.bold]}>{c.title}</Text>{!!c.reason && <Text lineBreakStrategyIOS="hangul-word" style={[big.body, styles.reason]}>{c.reason}</Text>}</View>)}</View>}
        {result.days.map(day => <View key={day.day} style={styles.day}>
          <Text style={[big.day, styles.dayTitle]}>{day.day}</Text>
          {day.meals.map((meal, i) => <View key={`${meal.time}-${i}`} style={styles.card}>
            <Text lineBreakStrategyIOS="hangul-word" style={big.menu}><Text style={styles.time}> {meal.time} </Text> {meal.menu}</Text>
            {!!meal.uses.length && <Text lineBreakStrategyIOS="hangul-word" style={big.body}>받은 식품: {meal.uses.join(', ')}</Text>}
            {!!meal.extra.length && <Text lineBreakStrategyIOS="hangul-word" style={big.body}>더 필요: {meal.extra.join(', ')}</Text>}
            {!!meal.steps.length && <Text lineBreakStrategyIOS="hangul-word" style={big.body}>만드는 법: {meal.steps.map((step, n) => `${'①②③'[n]} ${step}`).join('  ')}</Text>}
            {!!meal.tip && <Text lineBreakStrategyIOS="hangul-word" style={big.sub}>· {meal.tip}</Text>}
          </View>)}
        </View>)}
        {!!result.staffNotes.length && <View testID="meal-staff-notes" style={styles.staff}><Text style={shared.subheading}>담당자 참고 (인쇄되지 않음)</Text>{result.staffNotes.map((note, i) => <Text key={i} style={shared.body}>· {note}</Text>)}</View>}
        <Text style={shared.note}>AI가 제안한 식단입니다. 몸에 맞지 않거나 치료 중인 병이 있으면 의사와 상의하세요.</Text>
      </View>}
      {/* What is sent is for staff only; the result screen is the one shown to the person. */}
      {!result && <>
      <View style={shared.section}><Text style={shared.sectionTitle}>AI에 보내는 내용</Text></View>
      <Text style={shared.note}>이름, 주민등록번호, 전화번호, 주소는 보내지 않습니다. 메모 속 이름·연락처·주소는 삭제 후 보냅니다.</Text>
      <View testID="meal-outgoing" style={styles.card}>
        <Row label="나이" value={outgoing.age === null ? '정보 없음' : `${outgoing.age}세 (출생연도 기준)`} />
        <Row label="성별" value={outgoing.gender ?? '정보 없음'} />
        <Row label="특이사항" value={outgoing.specialNotes || '없음'} />
        <Row label="비고" value={outgoing.memo || '없음'} />
        <Row label="상담내용" value={outgoing.consultations.length ? outgoing.consultations.map(row => `${row.date ? row.date + ' ' : ''}${row.note}`).join('\n') : '없음'} />
        <Row label="받은 식품" value={outgoing.items.map(item => `${item.name} ${item.quantity}${item.unit}${item.parts.length ? ` (${item.parts.join(', ')})` : ''}`).join('\n')} />
      </View>
      </>}
    </ScrollView>}
  </Frame>;
}
function Row({ label, value }: { label: string; value: string }) {
  return <View style={styles.row}><Text style={styles.label}>{label}</Text><Text style={[shared.body, styles.value]}>{value}</Text></View>;
}
const big = StyleSheet.create({
  body: { color: colors.text, fontSize: 19, lineHeight: 29 }, sub: { color: colors.body, fontSize: 18, lineHeight: 27 },
  cell: { flex: 1, color: colors.text, fontSize: 18, lineHeight: 24, textAlign: 'center', paddingVertical: 8, paddingHorizontal: 2, borderLeftWidth: 1, borderColor: colors.ink },
  menu: { color: colors.text, fontSize: 21, lineHeight: 30, fontWeight: '700' }, day: { color: colors.text, fontSize: 23, lineHeight: 32, fontWeight: '700' },
});
const styles = StyleSheet.create({
  person: { color: colors.text, fontSize: 18, lineHeight: 26, fontWeight: '700' },
  card: { borderWidth: 1, borderColor: colors.cardBorder, borderRadius: radius.card, paddingHorizontal: 16, paddingVertical: 12, gap: 10 },
  row: { flexDirection: 'row', gap: 12 }, label: { width: 72, color: colors.text, fontSize: 15, lineHeight: 23, fontWeight: '700' }, value: { flex: 1 },
  meal: { gap: 2, borderTopWidth: 1, borderColor: colors.divider, paddingTop: 8 }, result: { gap: 12 },
  waiting: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  center: { textAlign: 'center' }, count: { textAlign: 'center', backgroundColor: colors.divider, borderRadius: 6, paddingVertical: 6, paddingHorizontal: 8 },
  table: { borderWidth: 1, borderLeftWidth: 0, borderColor: colors.ink, borderRadius: 4, overflow: 'hidden' },
  tableRow: { flexDirection: 'row', borderTopWidth: 1, borderColor: colors.ink, marginTop: -1 },
  firstCell: { flex: 0, width: 52 }, headCell: { fontWeight: '700', backgroundColor: colors.divider },
  cautions: { borderWidth: 2, borderColor: colors.ink, borderRadius: radius.card, paddingHorizontal: 14, paddingVertical: 10, gap: 4 },
  bold: { fontWeight: '700' }, reason: { paddingLeft: 14 }, day: { gap: 10 }, dayTitle: { borderBottomWidth: 2, borderColor: colors.ink, paddingBottom: 4 },
  time: { fontSize: 17, fontWeight: '700', borderWidth: 1, borderColor: colors.ink },
  staff: { backgroundColor: colors.divider, borderRadius: radius.card, padding: 12, gap: 4 },
});
