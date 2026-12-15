import type { ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, radius } from '../theme';

export type DialogAction = { id: string; label: string; onPress: () => void; primary?: boolean; danger?: boolean };
export function Dialog({ title, children, actions, onClose, testID }: {
  title: string; children?: ReactNode; actions: DialogAction[]; onClose: () => void; testID: string;
}) {
  return <Modal visible transparent animationType="fade" onRequestClose={onClose}>
    <View style={styles.backdrop}>
      <View testID={testID} accessibilityViewIsModal style={styles.dialog}>
        <Text accessibilityRole="header" style={styles.title}>{title}</Text>
        {children ? <ScrollView style={styles.body}>{children}</ScrollView> : null}
        <View style={styles.actions}>
          {actions.map(action => <Pressable key={action.id} testID={action.id} accessibilityRole="button" onPress={action.onPress}
            style={({ pressed }) => [styles.button, action.primary && styles.primary, pressed && styles.pressed]}>
            <Text style={[styles.label, action.danger && styles.danger, action.primary && styles.primaryLabel]}>{action.label}</Text>
          </Pressable>)}
        </View>
      </View>
    </View>
  </Modal>;
}
const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(31,40,65,0.42)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  dialog: { width: '100%', maxWidth: 420, maxHeight: '86%', backgroundColor: colors.background, borderRadius: radius.dialog, padding: 24, gap: 14 },
  title: { color: colors.text, fontSize: 21, lineHeight: 29, fontWeight: '700' },
  body: { flexGrow: 0, flexShrink: 1 },
  actions: { gap: 10, paddingTop: 4 },
  button: { minHeight: 52, borderRadius: radius.control, borderWidth: 1, borderColor: colors.inputBorder, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 10 },
  primary: { backgroundColor: colors.primary, borderColor: colors.primary },
  label: { color: colors.text, fontSize: 17, fontWeight: '700' }, primaryLabel: { color: colors.background }, danger: { color: colors.danger },
  pressed: { opacity: 0.7 },
});
