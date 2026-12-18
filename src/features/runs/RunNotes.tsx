import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { EFFORT_MAX, NOTE_MAX_LENGTH, updateRunNotes, type RunRecord } from '@/data';
import { useMutation } from '@/state/data-store';
import { ListSection, Text, space, type as typeScale, useTheme } from '@/ui';

import { EFFORT_LEVELS, effortBand, effortText } from './effort';

/** Ten-step effort scale. Tapping the current level again clears it; VoiceOver adjusts it by swiping up or down. */
export function EffortPicker({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  const { colors } = useTheme();
  const band = value !== null ? effortBand(value) : null;
  const fill = band === 'allOut' ? colors.danger : band === 'hard' ? colors.behind : colors.accent;
  const step = (delta: number) => onChange(Math.min(EFFORT_MAX, Math.max(1, (value ?? (delta > 0 ? 0 : EFFORT_MAX + 1)) + delta)));
  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel="Effort"
      accessibilityHint="Swipe up or down to change how hard the run felt"
      accessibilityValue={{ text: effortText(value) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => step(e.nativeEvent.actionName === 'increment' ? 1 : -1)}
      style={styles.picker}
    >
      <View style={styles.pickerHeader}>
        <Text variant="body">Effort</Text>
        <Text variant="body" numeric color={value === null ? 'secondaryLabel' : 'label'} weight={value === null ? '400' : '600'}>
          {effortText(value)}
        </Text>
      </View>
      <View style={styles.levels}>
        {EFFORT_LEVELS.map((n) => (
          <Pressable
            key={n}
            onPress={() => onChange(n === value ? null : n)}
            hitSlop={{ top: 10, bottom: 10 }}
            testID={`effort-${n}`}
            style={({ pressed }) => [
              styles.level,
              { backgroundColor: value !== null && n <= value ? fill : colors.fill, opacity: pressed ? 0.6 : 1 },
            ]}
          />
        ))}
      </View>
      <View style={styles.scale}>
        <Text variant="caption" color="secondaryLabel">
          Easy
        </Text>
        <Text variant="caption" color="secondaryLabel">
          All Out
        </Text>
      </View>
    </View>
  );
}

/** "How It Felt": the run's effort rating and the runner's note, saved as they change. */
export function RunNotes({ run }: { run: RunRecord }) {
  const { colors } = useTheme();
  const mutate = useMutation();
  // local copies keep typing and tapping instant; the database catches up behind them
  const [effort, setEffort] = useState(run.effort);
  const [draft, setDraft] = useState(run.note ?? '');
  // the note as typed and as last saved. Done in the header closes the screen with the keyboard still up,
  // and then the field never reports that editing ended, so what's left unsaved is saved as it closes.
  const note = useRef({ typed: run.note ?? '', saved: run.note });

  const changeEffort = (v: number | null) => {
    setEffort(v);
    void mutate((db) => updateRunNotes(db, run.id, { effort: v }));
  };
  const changeNote = (text: string) => {
    note.current.typed = text;
    setDraft(text);
  };
  const saveNote = useCallback(() => {
    const { typed, saved } = note.current;
    if ((typed.trim() || null) === saved) return;
    note.current.saved = typed.trim() || null;
    void mutate((db) => updateRunNotes(db, run.id, { note: typed }));
  }, [mutate, run.id]);
  useEffect(() => saveNote, [saveNote]);

  return (
    <ListSection header="How It Felt" footer="Effort uses the 1–10 scale from Apple’s Workout app. Notes stay on this iPhone.">
      <EffortPicker value={effort} onChange={changeEffort} />
      <TextInput
        value={draft}
        onChangeText={changeNote}
        onEndEditing={saveNote}
        multiline
        maxLength={NOTE_MAX_LENGTH}
        placeholder="Add a note: weather, shoes, how your legs felt…"
        placeholderTextColor={colors.tertiaryLabel}
        accessibilityLabel="Note"
        style={[typeScale.body, styles.note, { color: colors.label }]}
      />
    </ListSection>
  );
}

const styles = StyleSheet.create({
  picker: { paddingHorizontal: space.l, paddingTop: space.m, paddingBottom: space.s, gap: space.s },
  pickerHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  levels: { flexDirection: 'row', gap: 4, paddingVertical: space.xs },
  level: { flex: 1, height: 24, borderRadius: 6 },
  scale: { flexDirection: 'row', justifyContent: 'space-between' },
  note: { paddingHorizontal: space.l, paddingTop: space.m, paddingBottom: space.m, minHeight: 88, textAlignVertical: 'top' },
});
