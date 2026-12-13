import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ProfileAvatar, TaskIcon, type TaskId } from '../components/TaskIcons';
import { FmsCloudContext } from '../context/FmsCloudContext';
import { HOME_NEAR_EXPIRY_DAYS, summarizeHome, type HomeExpiryRow, type HomeSummary } from '../lib/homeSummary';
import { colors } from '../theme';

export const tasks: ReadonlyArray<{ id: TaskId; label: string }> = [
  { id: 'nutrition-registration', label: '영양성분 등록' },
  { id: 'inventory', label: '재고 현황' },
  { id: 'distribution', label: '배분 추천' },
  { id: 'nutrition-calculation', label: '맞춤 식단' },
];

const VISIBLE_ROWS = 4;
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

function dayLabel(daysLeft: number) {
  if (daysLeft < 0) return '기한 경과';
  return daysLeft === 0 ? 'D-day' : `D-${daysLeft}`;
}

function quantityLabel(row: HomeExpiryRow) {
  const amount = row.quantity.toLocaleString('ko-KR', { maximumFractionDigits: 6 });
  return row.unit ? `${amount} ${row.unit}` : amount;
}

type Props = {
  onSelectTask: (task: TaskId) => void;
  onOpenProfile: () => void;
};

export function TaskSelectionScreen({ onSelectTask, onOpenProfile }: Props) {
  const client = useContext(FmsCloudContext);
  const [summary, setSummary] = useState<HomeSummary | null>(null);
  const [failed, setFailed] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const mounted = useRef(true);
  const request = useRef(0);

  const load = useCallback(async () => {
    if (!client) return;
    const current = ++request.current;
    setFailed(false);
    try {
      const stock = await client.loadDistributionInventory();
      if (mounted.current && current === request.current) setSummary(summarizeHome(stock));
    } catch {
      if (mounted.current && current === request.current) setFailed(true);
    }
  }, [client]);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => { mounted.current = false; };
  }, [load]);

  const now = new Date();
  const dateText = `${now.getMonth() + 1}월 ${now.getDate()}일 ${WEEKDAYS[now.getDay()]}요일`;
  const counts: Partial<Record<TaskId, string>> = {
    'nutrition-registration': summary && summary.unregistered > 0 ? `미등록 ${summary.unregistered}` : undefined,
    inventory: summary && summary.nearExpiry > 0 ? `임박 ${summary.nearExpiry}` : undefined,
  };
  const rows = summary ? (showAll ? summary.rows : summary.rows.slice(0, VISIBLE_ROWS)) : [];

  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView testID="task-selection-screen" contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.content}>
          <View style={styles.header}>
            <View style={styles.headerText}>
              <Text style={styles.date}>{dateText}</Text>
              <Text accessibilityRole="header" style={styles.title}>업무 선택</Text>
            </View>
            <Pressable
              testID="profile-button"
              accessibilityRole="button"
              accessibilityLabel="프로필"
              onPress={onOpenProfile}
              style={({ pressed }) => [styles.profileButton, pressed && styles.pressed]}
            >
              <ProfileAvatar size={44} />
            </Pressable>
          </View>

          <View testID="task-list" style={styles.taskList}>
            {tasks.map((task) => {
              const count = counts[task.id];
              return (
                <Pressable
                  key={task.id}
                  testID={`task-${task.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={count ? `${task.label}, ${count}` : task.label}
                  onPress={() => onSelectTask(task.id)}
                  style={({ pressed }) => [styles.taskRow, pressed && styles.pressed]}
                >
                  <View testID={`icon-${task.id}`} style={styles.iconSlot}>
                    <TaskIcon task={task.id} size={48} />
                  </View>
                  <Text testID={`label-${task.id}`} style={styles.taskLabel}>{task.label}</Text>
                  {count && <Text testID={`count-${task.id}`} style={styles.count}>{count}</Text>}
                  <Text accessible={false} style={styles.chevron}>›</Text>
                </Pressable>
              );
            })}
          </View>

          <View testID="expiry-section" style={styles.expirySection}>
            <View style={styles.sectionHeader}>
              <Text accessibilityRole="header" style={styles.sectionTitle}>기한 확인 필요</Text>
              {summary && summary.rows.length > VISIBLE_ROWS && (
                <Pressable testID="expiry-toggle" accessibilityRole="button" onPress={() => setShowAll(value => !value)} style={styles.toggle}>
                  <Text style={styles.link}>{showAll ? '접기' : '전체 보기'}</Text>
                </Pressable>
              )}
            </View>
            <View style={styles.expiryList}>
              {failed ? (
                <View style={styles.message} accessibilityRole="alert">
                  <Text style={styles.note}>기한 정보를 불러오지 못했습니다.</Text>
                  <Pressable testID="expiry-retry" accessibilityRole="button" onPress={() => { void load(); }} style={styles.toggle}>
                    <Text style={styles.link}>다시 시도</Text>
                  </Pressable>
                </View>
              ) : !summary ? (
                <Text style={[styles.note, styles.message]}>{client ? '기한 정보를 불러오고 있습니다.' : ''}</Text>
              ) : !summary.rows.length ? (
                <Text testID="expiry-empty" style={[styles.note, styles.message]}>오늘부터 {HOME_NEAR_EXPIRY_DAYS}일 안에 기한이 끝나는 재고가 없습니다.</Text>
              ) : rows.map((row) => (
                <View
                  key={row.id}
                  testID={`expiry-${row.id}`}
                  accessible
                  accessibilityLabel={`${dayLabel(row.daysLeft)}, ${row.name}, ${quantityLabel(row)}, ${row.expiryDate}`}
                  style={styles.expiryRow}
                >
                  <Text style={[styles.status, row.daysLeft < 0 && styles.expired]}>{dayLabel(row.daysLeft)}</Text>
                  <Text style={styles.itemName} numberOfLines={1}>{row.name}</Text>
                  <Text style={styles.itemMeta}>{quantityLabel(row)}</Text>
                  <Text style={[styles.itemMeta, styles.itemDate]}>{row.expiryDate.slice(5).replace('-', '/')}</Text>
                </View>
              ))}
            </View>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  scroll: { flexGrow: 1, paddingBottom: 40 },
  content: { width: '100%', maxWidth: 500, alignSelf: 'center', paddingHorizontal: 24, paddingTop: 28 },
  header: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' },
  headerText: { flexShrink: 1, gap: 2 },
  date: { color: colors.body, fontSize: 15 },
  title: { color: colors.ink, fontSize: 30, fontWeight: '800', letterSpacing: -0.6 },
  profileButton: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  taskList: { marginTop: 22, borderTopWidth: 1.5, borderTopColor: colors.ink },
  taskRow: { minHeight: 70, flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: 1, borderBottomColor: colors.divider },
  iconSlot: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  taskLabel: { flex: 1, color: colors.text, fontSize: 18, fontWeight: '700' },
  count: { color: colors.accentText, fontSize: 15, fontWeight: '700' },
  chevron: { color: '#A0A6B2', fontSize: 26, fontWeight: '300', paddingLeft: 4 },
  expirySection: { marginTop: 32 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 },
  sectionTitle: { color: colors.ink, fontSize: 17, fontWeight: '700' },
  toggle: { minHeight: 44, justifyContent: 'center' },
  link: { color: colors.accentText, fontSize: 15, fontWeight: '600', textDecorationLine: 'underline' },
  expiryList: { borderTopWidth: 1.5, borderTopColor: colors.ink },
  expiryRow: { flexDirection: 'row', alignItems: 'center', minHeight: 48, borderBottomWidth: 1, borderBottomColor: colors.divider, gap: 8 },
  status: { width: 76, color: colors.text, fontSize: 15, fontWeight: '700' },
  expired: { color: colors.danger },
  itemName: { flex: 1, color: colors.text, fontSize: 16 },
  itemMeta: { color: colors.body, fontSize: 15, textAlign: 'right' },
  itemDate: { minWidth: 48 },
  message: { paddingVertical: 14, gap: 4 },
  note: { color: colors.body, fontSize: 15, lineHeight: 22 },
  pressed: { opacity: 0.7 },
});
