import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { emptyParts, isMeasured, partsFromBasis, textFromParts, type BasisParts } from '../lib/basisParts';
import { formatBasisText } from '../lib/nutritionReview';
import type { NutritionBasis } from '../lib/nutrition.types';
import { colors, radius } from '../theme';
import { QuantityInput, UnitPicker } from './QuantityInput';

const presets = [['총 내용량 당', 'total'], ['100g 당', '100g'], ['100mL 당', '100ml']] as const;

/** Common bases are one tap. Any other amount is a number and a unit from the list, so nothing has to be typed in English. */
export function BasisInput({ id, value, basis, onChange }: { id: string; value: string; basis?: NutritionBasis; onChange: (text: string) => void }) {
  // Chosen explicitly: while "1000" is being typed, "100" must not jump to the 100g button.
  const [choice, setChoice] = useState<string>(() => basis?.type === 'total_package' ? 'total' : presets.find(([label]) => label === formatBasisText(value))?.[1] ?? 'custom');
  const [parts, setParts] = useState<BasisParts>(() => choice === 'custom' ? partsFromBasis(basis) : emptyParts);
  const change = (next: Partial<BasisParts>) => { const updated = { ...parts, ...next }; setParts(updated); onChange(textFromParts(updated)); };
  return <View style={styles.group}>
    <View style={styles.options}>{[...presets, ['직접 입력', 'custom'] as const].map(([label, key]) => {
      const selected = choice === key;
      return <Pressable key={key} testID={`${id}-${key}`} accessibilityRole="button" accessibilityState={{ selected }} style={[styles.option, selected && styles.selected]}
        onPress={() => { if (selected) return; setChoice(key); onChange(key === 'custom' ? textFromParts(parts) : label); }}>
        <Text style={[styles.optionText, selected && styles.selectedText]}>{label}</Text>
      </Pressable>;
    })}</View>
    {choice === 'custom' && <>
      <View style={styles.line}>
        <QuantityInput testID={`${id}-quantity`} accessibilityLabel="기준의 양" value={parts.quantity} onChangeText={quantity => change({ quantity })} style={styles.input} />
        <UnitPicker id={`${id}-unit`} label="기준 단위" value={parts.unit} onChange={unit => change({ unit })} />
        <Text style={styles.text}>당</Text>
      </View>
      {!!parts.unit && !isMeasured(parts.unit) && <View testID={`${id}-inner`} style={styles.inner}>
        <Text style={styles.text}>{parts.quantity || '1'}{parts.unit}의 양 <Text style={styles.note}>(모르면 비워 두세요)</Text></Text>
        <View style={styles.line}>
          <QuantityInput testID={`${id}-inner-quantity`} accessibilityLabel={`${parts.quantity || '1'}${parts.unit}의 양`} value={parts.innerQuantity} onChangeText={innerQuantity => change({ innerQuantity })} style={styles.input} />
          <UnitPicker id={`${id}-inner-unit`} label={`${parts.unit}의 양 단위`} measuredOnly value={parts.innerUnit} onChange={innerUnit => change({ innerUnit })} />
        </View>
      </View>}
    </>}
  </View>;
}
const styles = StyleSheet.create({
  group: { gap: 10 }, options: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  option: { minHeight: 44, justifyContent: 'center', borderWidth: 1, borderColor: colors.cardBorder, borderRadius: 8, paddingHorizontal: 10 },
  selected: { backgroundColor: colors.primary, borderColor: colors.primary },
  optionText: { color: colors.primary, fontSize: 16, fontWeight: '600' }, selectedText: { color: colors.background },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10 }, inner: { gap: 8 },
  text: { color: colors.text, fontSize: 16, lineHeight: 25 }, note: { color: colors.body, fontSize: 14 },
  input: { minWidth: 76, maxWidth: 130, minHeight: 46, padding: 10, color: colors.text, fontSize: 18, borderColor: colors.inputBorder, borderWidth: 1, borderRadius: radius.control, backgroundColor: colors.background, textAlign: 'right' },
});
