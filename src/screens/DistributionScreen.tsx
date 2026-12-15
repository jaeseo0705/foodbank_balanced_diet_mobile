import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BackIcon } from '../components/TaskIcons';
import { useFmsCloud } from '../context/FmsCloudContext';
import type { DistributionPlan } from '../lib/distributionPlan';
import { colors, radius } from '../theme';
import { DistributionPlanScreen } from './DistributionPlanScreen';

export function planTitle(date: string, thisYear = new Date().getFullYear()): string {
  const [year, month, day] = date.split('-').map(Number);
  return `${year === thisYear ? '' : `${year}년 `}${month}월 ${day}일 배분`;
}

export function DistributionScreen({ onBack }: { onBack: () => void }) {
  const client = useFmsCloud();
  const [plans, setPlans] = useState<DistributionPlan[]>();
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<DistributionPlan | 'new'>();
  const sequence = useRef(0);
  const load = useCallback(async () => {
    const current = ++sequence.current;
    setPlans(undefined); setError('');
    try { const next = await client.loadDistributionPlans(); if (current === sequence.current) setPlans(next); }
    catch (reason) { if (current === sequence.current) setError(reason instanceof Error ? reason.message : '배분안을 불러오지 못했습니다. 다시 시도해 주세요.'); }
  }, [client]);
  useEffect(() => { void load(); return () => { sequence.current++; }; }, [load]);
  useEffect(() => {
    if (editing) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { onBack(); return true; });
    return () => subscription.remove();
  }, [editing, onBack]);

  if (editing) return <DistributionPlanScreen plans={plans ?? []} plan={editing === 'new' ? undefined : editing} onClose={changed => {
    setEditing(undefined);
    if (changed) void load();
  }} />;
  return <SafeAreaView testID="section-screen" style={styles.screen}>
    <View testID="distribution-screen" style={styles.content}>
      <View style={styles.header}>
        <Pressable testID="back-button" accessibilityRole="button" accessibilityLabel="뒤로" onPress={onBack} style={styles.headerButton}><BackIcon /></Pressable>
        <Text accessibilityRole="header" style={styles.title}>배분</Text>
        <Pressable testID="plan-refresh" accessibilityRole="button" accessibilityLabel="배분안 새로고침" onPress={() => { void load(); }} style={[styles.headerButton, styles.right]}><Text style={styles.link}>새로고침</Text></Pressable>
      </View>
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>저장한 배분안</Text>
        {!!plans?.length && <Text style={styles.body}>{plans.length}건</Text>}
      </View>
      {error ? <View style={styles.status}>
        <Text testID="plan-list-error" accessibilityRole="alert" style={styles.body}>{error}</Text>
        <Pressable testID="plan-list-retry" accessibilityRole="button" onPress={() => { void load(); }} style={styles.retry}><Text style={styles.link}>다시 시도</Text></Pressable>
      </View> : !plans ? <View style={styles.status}><ActivityIndicator accessibilityLabel="배분안 불러오는 중" color={colors.primary} /></View>
        : <FlatList data={plans} keyExtractor={plan => plan.id} contentContainerStyle={styles.list}
          ListEmptyComponent={<Text testID="plan-list-empty" style={[styles.body, styles.empty]}>저장한 배분안이 없습니다.</Text>}
          renderItem={({ item }) => <Pressable testID={`plan-${item.id}`} accessibilityRole="button" onPress={() => setEditing(item)} style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
            <View style={styles.cardText}>
              <Text style={styles.name}>{planTitle(item.date)}</Text>
              <Text style={styles.body}>{item.items.length}개 물품</Text>
              <Text numberOfLines={2} style={styles.body}>{item.items.map(row => row.name).join(', ')}</Text>
            </View>
            <Text accessible={false} style={styles.chevron}>›</Text>
          </Pressable>} />}
      {!!plans && <View style={styles.bottom}>
        <Pressable testID="plan-new" accessibilityRole="button" onPress={() => setEditing('new')} style={styles.primary}><Text style={styles.primaryText}>새 배분안</Text></Pressable>
      </View>}
    </View>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { flex: 1, width: '100%', maxWidth: 500, alignSelf: 'center', paddingHorizontal: 24 },
  header: { flexDirection: 'row', alignItems: 'center', paddingTop: 16, paddingBottom: 12 },
  headerButton: { minWidth: 64, minHeight: 48, justifyContent: 'center' }, right: { alignItems: 'flex-end' },
  title: { flex: 1, textAlign: 'center', fontSize: 23, fontWeight: '700', color: colors.text },
  section: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', borderTopWidth: 1.5, borderTopColor: colors.ink, paddingTop: 12, paddingBottom: 14 },
  sectionTitle: { color: colors.text, fontSize: 18, fontWeight: '700', lineHeight: 26 },
  body: { color: colors.body, fontSize: 15, lineHeight: 23 },
  link: { color: colors.primary, fontSize: 15, fontWeight: '600', lineHeight: 23 },
  status: { flex: 1, paddingTop: 24, gap: 8 }, retry: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  list: { gap: 12, paddingBottom: 24, flexGrow: 1 }, empty: { textAlign: 'center', paddingTop: 48 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 16, borderWidth: 1, borderColor: colors.cardBorder, borderRadius: radius.card },
  cardText: { flex: 1, gap: 5 }, name: { color: colors.text, fontSize: 18, lineHeight: 26, fontWeight: '700' },
  chevron: { color: '#A0A6B2', fontSize: 26, fontWeight: '300' }, pressed: { opacity: 0.7 },
  bottom: { paddingVertical: 10, marginHorizontal: -24, paddingHorizontal: 24, borderTopWidth: 1, borderColor: colors.divider },
  primary: { minHeight: 52, backgroundColor: colors.primary, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center', padding: 12 },
  primaryText: { color: colors.background, fontSize: 17, fontWeight: '700' },
});
