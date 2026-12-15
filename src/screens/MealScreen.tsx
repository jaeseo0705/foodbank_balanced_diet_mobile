import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Dialog } from '../components/Dialog';
import { Field, Input, planStyles as shared, StockStatus } from '../components/PlanParts';
import { BackIcon } from '../components/TaskIcons';
import { useFmsCloud } from '../context/FmsCloudContext';
import { localToday, planDay, type DistributionPlan } from '../lib/distributionPlan';
import type { ReceivedItemsReply, Recipient } from '../lib/receivedItems';
import { colors, radius } from '../theme';
import { ReceivedItemsScreen } from './ReceivedItemsScreen';

const message = (reason: unknown) => reason instanceof Error ? reason.message : '불러오지 못했습니다. 다시 시도해 주세요.';
// Today's plan, else the latest earlier one, else the nearest coming one. Plans are sorted newest first.
export const planForToday = (plans: DistributionPlan[], today: string) => plans.find(plan => plan.date <= today) ?? plans.at(-1);

// A meal is suggested only for someone who asked, and only from a saved plan.
export function MealScreen({ onBack }: { onBack: () => void }) {
  const client = useFmsCloud();
  const [plans, setPlans] = useState<DistributionPlan[]>(), [plan, setPlan] = useState<DistributionPlan>();
  const [reply, setReply] = useState<ReceivedItemsReply>(), [error, setError] = useState('');
  const [query, setQuery] = useState(''), [choosing, setChoosing] = useState(false), [person, setPerson] = useState<Recipient>();
  const sequence = useRef(0);
  const loadPeople = useCallback(async (next: DistributionPlan) => {
    const current = ++sequence.current;
    setPlan(next); setReply(undefined); setError('');
    try { const value = await client.loadReceivedItems(next.id); if (current === sequence.current) setReply(value); }
    catch (reason) { if (current === sequence.current) setError(message(reason)); }
  }, [client]);
  const load = useCallback(async (keep?: string) => {
    const current = ++sequence.current;
    setPlans(undefined); setReply(undefined); setError('');
    try {
      const rows = await client.loadDistributionPlans();
      if (current !== sequence.current) return;
      setPlans(rows);
      const next = rows.find(row => row.id === keep) ?? planForToday(rows, localToday());
      if (next) await loadPeople(next); else setPlan(undefined);
    } catch (reason) { if (current === sequence.current) setError(message(reason)); }
  }, [client, loadPeople]);
  useEffect(() => { void load(); return () => { sequence.current++; }; }, [load]);
  useEffect(() => {
    if (person) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { onBack(); return true; });
    return () => subscription.remove();
  }, [person, onBack]);

  if (person && plan && reply) return <ReceivedItemsScreen plan={plan} recipient={person} saved={reply.received.find(row => row.recipientId === person.id)} onClose={changed => {
    setPerson(undefined);
    if (changed) void loadPeople(plan);
  }} />;
  const key = query.trim().toLocaleLowerCase(), rows = (reply?.recipients ?? []).filter(row => !key || row.name.toLocaleLowerCase().includes(key));
  return <SafeAreaView testID="section-screen" style={shared.screen}>
    <View testID="meal-screen" style={shared.content}>
      <View style={shared.header}>
        <Pressable testID="back-button" accessibilityRole="button" accessibilityLabel="뒤로" onPress={onBack} style={shared.headerButton}><BackIcon /></Pressable>
        <Text accessibilityRole="header" style={shared.title}>맞춤 식단</Text>
        <Pressable testID="meal-refresh" accessibilityRole="button" accessibilityLabel="새로고침" onPress={() => { void load(plan?.id); }} style={[shared.headerButton, shared.right]}><Text style={shared.link}>새로고침</Text></Pressable>
      </View>
      {plans && !plans.length ? <Text testID="meal-no-plan" style={shared.empty}>저장한 배분안이 없습니다.{'\n'}‘배분’에서 배분안을 먼저 저장해 주세요.</Text> : !plans || !plan ? <StockStatus error={error} onRetry={() => { void load(); }} /> : <View style={styles.main}>
        <Field label="배분안"><Pressable testID="meal-plan" accessibilityRole="button" accessibilityLabel={`배분안 선택, ${planDay(plan.date)}`} onPress={() => setChoosing(true)} style={styles.select}>
          <Text style={styles.selectText}>{planDay(plan.date)} · {plan.items.length}개 물품</Text><Text accessible={false} style={styles.chevron}>›</Text>
        </Pressable></Field>
        <View style={shared.section}><Text style={shared.sectionTitle}>식단을 요청한 이용자</Text></View>
        {!reply ? <StockStatus error={error} onRetry={() => { void loadPeople(plan); }} /> : <>
          <Input testID="meal-person-query" accessibilityLabel="이용자 이름 검색" placeholder="이용자 이름 검색" value={query} onChangeText={setQuery} autoCorrect={false} />
          <FlatList data={rows} keyExtractor={row => row.id} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
            ListEmptyComponent={<Text testID="meal-person-empty" style={shared.empty}>{key ? '검색 결과가 없습니다.' : 'FMS에 지원 중인 이용자가 없습니다.'}</Text>}
            renderItem={({ item }) => {
              const saved = reply.received.find(row => row.recipientId === item.id);
              return <Pressable testID={`meal-person-${item.id}`} accessibilityRole="button" onPress={() => setPerson(item)} style={({ pressed }) => [styles.person, pressed && styles.pressed]}>
                <View style={shared.itemText}><Text style={shared.name}>{item.name}</Text>{!!item.note && <Text style={shared.note}>{item.note}</Text>}</View>
                {!!saved && <Text style={shared.tag}>물품 확인함</Text>}
                <Text accessible={false} style={styles.chevron}>›</Text>
              </Pressable>;
            }} />
        </>}
      </View>}
    </View>
    {choosing && plans && <Dialog testID="meal-plan-dialog" title="배분안 선택" onClose={() => setChoosing(false)} actions={[{ id: 'meal-plan-cancel', label: '취소', onPress: () => setChoosing(false) }]}>
      {plans.map(row => <Pressable key={row.id} testID={`meal-plan-${row.id}`} accessibilityRole="button" accessibilityState={{ selected: row.id === plan?.id }} onPress={() => { setChoosing(false); if (row.id !== plan?.id) void loadPeople(row); }} style={styles.planRow}>
        <Text style={shared.name}>{planDay(row.date)}{row.id === plan?.id ? ' ✓' : ''}</Text><Text numberOfLines={1} style={shared.body}>{row.items.map(item => item.name).join(', ')}</Text>
      </Pressable>)}
    </Dialog>}
  </SafeAreaView>;
}
const styles = StyleSheet.create({
  main: { flex: 1, gap: 16 },
  select: { minHeight: 50, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.inputBorder, borderRadius: radius.control, paddingHorizontal: 14 },
  selectText: { flex: 1, color: colors.text, fontSize: 17 }, chevron: { color: '#A0A6B2', fontSize: 26, fontWeight: '300' },
  person: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderBottomWidth: 1, borderColor: colors.divider },
  planRow: { paddingVertical: 12, borderTopWidth: 1, borderColor: colors.divider }, pressed: { opacity: 0.7 },
});
