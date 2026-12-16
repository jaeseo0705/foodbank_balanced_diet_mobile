import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Frame, planStyles as shared, Primary, Secondary, StockStatus } from '../components/PlanParts';
import { useFmsCloud } from '../context/FmsCloudContext';
import { planDay, type DistributionPlan } from '../lib/distributionPlan';
import type { MealOutgoing, MealPlan } from '../lib/mealSuggestion';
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
  async function suggest() {
    if (busy) return;
    setBusy(true); setError('');
    try { const reply = await client.mealSuggestion('suggest', plan.id, recipient.id, nutrition); if (active.current) { setOutgoing(reply.outgoing); setResult(reply.plan); } }
    catch (reason) { if (active.current) setError(message(reason)); }
    finally { if (active.current) setBusy(false); }
  }
  const bottom = !outgoing ? null : result ? <Secondary testID="meal-suggest-again" label="다시 추천" disabled={busy} onPress={() => { void suggest(); }} />
    : <>{!!error && <Text testID="meal-suggest-error" accessibilityRole="alert" style={shared.error}>{error}</Text>}
      <Primary testID="meal-suggest" label={busy ? '식단을 만드는 중… (최대 1분)' : '이 내용으로 식단 추천'} disabled={busy} onPress={() => { void suggest(); }} /></>;
  return <Frame title={result ? '이렇게 먹으면 좋아요' : '식단 추천'} onBack={() => { if (!busy) onBack(); }} testID="meal-suggestion-screen" bottom={bottom}>
    {!outgoing ? <StockStatus error={loadError} onRetry={() => { void preview(); }} /> :
    <ScrollView contentContainerStyle={shared.scroll}>
      <View><Text style={styles.person}>{recipient.name}</Text><Text style={shared.body}>{planDay(plan.date)} 배분안</Text></View>
      {busy && !result && <View style={styles.waiting}><ActivityIndicator color={colors.primary} /><Text style={shared.body}>AI가 식단을 만들고 있습니다.</Text></View>}
      {result && <View testID="meal-suggest-result" style={styles.result}>
        <Text style={shared.body}>{result.summary}</Text>
        {result.days.map(day => <View key={day.day} style={styles.card}>
          <Text style={shared.subheading}>{day.day}</Text>
          {day.meals.map((meal, i) => <View key={`${meal.time}-${i}`} style={styles.meal}>
            <Text style={shared.name}>{meal.time} · {meal.menu}</Text>
            {!!meal.uses.length && <Text style={shared.body}>받은 식품: {meal.uses.join(', ')}</Text>}
            {!!meal.extra.length && <Text style={shared.note}>더 필요한 재료: {meal.extra.join(', ')}</Text>}
            {!!meal.tip && <Text style={shared.note}>{meal.tip}</Text>}
          </View>)}
        </View>)}
        {!!result.cautions.length && <View style={styles.card}><Text style={shared.subheading}>주의할 점</Text>{result.cautions.map((text, i) => <Text key={i} style={shared.body}>· {text}</Text>)}</View>}
        <Text style={shared.note}>AI가 만든 제안입니다. 직원이 확인한 뒤 안내해 주세요. 의료적인 판단을 대신하지 않습니다.</Text>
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
const styles = StyleSheet.create({
  person: { color: colors.text, fontSize: 18, lineHeight: 26, fontWeight: '700' },
  card: { borderWidth: 1, borderColor: colors.cardBorder, borderRadius: radius.card, paddingHorizontal: 16, paddingVertical: 12, gap: 10 },
  row: { flexDirection: 'row', gap: 12 }, label: { width: 72, color: colors.text, fontSize: 15, lineHeight: 23, fontWeight: '700' }, value: { flex: 1 },
  meal: { gap: 2, borderTopWidth: 1, borderColor: colors.divider, paddingTop: 8 }, result: { gap: 12 },
  waiting: { flexDirection: 'row', alignItems: 'center', gap: 10 },
});
