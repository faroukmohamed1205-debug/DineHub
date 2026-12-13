import { useState } from 'react';
import { Image, View } from 'react-native';
import { money } from '../api';
import { Field } from './Field';
import { MBadge, MButton, MCard, MChip, MRow, T } from './kit';
import { useCopy } from './copy';
import {
  lineTotal,
  maxSelectable,
  menuLabel,
  normalizeSelections,
  optionLabels,
  unitPrice,
  validateSelections,
  type MenuChoiceGroup,
  type MenuDish,
  type Selections,
} from './menu';
import { menuText } from './menu-copy';
import { useMarketplace } from './provider';

/**
 * The item customization sheet for menu customization v1.
 *
 * It shows what the service served — the image when there is one, the name and
 * description in the language being read, the advertised price, every choice
 * group with its Arabic and English labels and its extra charge, the notes
 * field, the quantity and a total derived from the served prices — and it
 * refuses to add until every required group has a choice. Nothing here invents
 * a price, an option or an availability: an unavailable dish cannot be added.
 *
 * A group is single-choice unless the served maxSelections says otherwise, so a
 * size, a cooking preference and a sauce are all just groups here: the sheet
 * never hardcodes an option name, it renders whatever the menu served and states
 * the limit the group carries ("choose one", or "choose up to N · selected M").
 * A group still missing a required choice says so on its own line, so a long
 * sheet with several groups points at the one that is not answered yet.
 *
 * The same sheet edits an existing cart line: `initial` prefills the selection,
 * the notes and the quantity it already had, and `submitLabel` says what the
 * button does, so an edit can never silently drop what the customer chose.
 *
 * Only the kit, Field, useCopy and useMarketplace APIs the rest of the app
 * already uses are used here, so the file typechecks against the real design
 * system rather than against an assumed one.
 */
export function ItemCustomization({
  dish,
  onCancel,
  onAdd,
  initial,
  submitLabel,
}: {
  dish: MenuDish;
  onCancel: () => void;
  onAdd: (selections: Selections, notes: string, quantity: number) => void;
  /** Prefill for editing a line the cart already holds. */
  initial?: { selections: Selections; notes: string; quantity: number };
  /** Overrides the submit button's label, e.g. when the sheet edits a line. */
  submitLabel?: string;
}) {
  const { app } = useMarketplace();
  const { language } = useCopy();
  const [selections, setSelections] = useState<Selections>(() => (initial ? initial.selections : {}));
  const [notes, setNotes] = useState(() => (initial ? initial.notes : ''));
  const [quantity, setQuantity] = useState(() =>
    initial ? Math.min(99, Math.max(1, Math.trunc(initial.quantity))) : 1);

  const validation = validateSelections(dish, selections);
  const unit = unitPrice(dish, selections);
  const total = lineTotal(unit, quantity);
  const chosen = optionLabels(dish, selections, language);
  const name = language === 'en' ? dish.name : dish.nameAr;
  const description = language === 'en' ? dish.description : dish.descriptionAr;

  const toggle = (group: MenuChoiceGroup, choiceId: string) => {
    setSelections(current => {
      const existing = current[group.id] ?? [];
      const limit = maxSelectable(group);
      const has = existing.indexOf(choiceId) >= 0;
      let next: string[];
      if (has) next = existing.filter(id => id !== choiceId);
      else if (limit <= 1) next = [choiceId];
      else if (existing.length >= limit) next = existing;
      else next = existing.concat([choiceId]);
      const updated: Selections = { ...current };
      if (next.length === 0) delete updated[group.id];
      else updated[group.id] = next;
      return updated;
    });
  };

  const canAdd = validation.ok && dish.available;

  return (
    <MCard>
      {dish.imageUrl ? (
        <Image
          accessibilityLabel={name}
          source={{ uri: dish.imageUrl }}
          style={{ height: 180, borderRadius: app.radius.lg, resizeMode: 'cover' }}
        />
      ) : null}

      <T tone="title">{name}</T>
      {description.length > 0 ? <T tone="caption" muted>{description}</T> : null}
      <MRow style={{ flexWrap: 'wrap' }}>
        <T tone="heading">{money(dish.pricePiastres, language)}</T>
        <T tone="caption" muted>{menuLabel('customise', language)}</T>
        {dish.available ? null : <MBadge label={menuLabel('soldOut', language)} tone="neutral" />}
      </MRow>

      {dish.choiceGroups.map(group => {
        const limit = maxSelectable(group);
        const picked = (selections[group.id] ?? []).length;
        const missing = validation.missing.indexOf(group.id) >= 0;
        return (
          <View key={group.id} style={{ gap: app.spacing.sm }}>
            <MRow style={{ flexWrap: 'wrap' }}>
              <T tone="label">{language === 'en' ? group.labelEn : group.labelAr}</T>
              <MBadge
                label={menuLabel(group.required ? 'required' : 'optional', language)}
                tone={group.required ? 'success' : 'neutral'}
              />
              <T tone="caption" muted>
                {limit > 1
                  ? menuText('group.chooseUpTo', language)
                    + ' ' + String(limit)
                    + ' \u00b7 ' + menuText('group.selected', language)
                    + ' ' + String(picked)
                  : menuText('group.chooseOne', language)}
              </T>
            </MRow>
            <MRow style={{ flexWrap: 'wrap' }}>
              {group.choices.map(choice => {
                const extra = choice.extraPiastres ?? 0;
                const label = language === 'en' ? choice.labelEn : choice.labelAr;
                return (
                  <MChip
                    key={choice.id}
                    label={extra > 0 ? label + ' \u00b7 ' + money(extra, language) : label}
                    selected={(selections[group.id] ?? []).indexOf(choice.id) >= 0}
                    onPress={() => toggle(group, choice.id)}
                  />
                );
              })}
            </MRow>
            {missing ? <MBadge label={menuText('group.missing', language)} tone="neutral" /> : null}
          </View>
        );
      })}

      {chosen.length > 0 ? <T tone="caption" muted>{chosen.join(' \u00b7 ')}</T> : null}

      <Field
        label={menuLabel('notes', language)}
        value={notes}
        onChangeText={setNotes}
        placeholder={menuLabel('notesHint', language)}
      />

      <MRow style={{ flexWrap: 'wrap' }}>
        <T tone="label">{menuLabel('quantity', language)}</T>
        <MButton
          label="\u2212"
          variant="secondary"
          disabled={quantity <= 1}
          onPress={() => setQuantity(value => Math.max(1, value - 1))}
        />
        <T tone="heading">{String(quantity)}</T>
        <MButton
          label="+"
          variant="secondary"
          disabled={quantity >= 99}
          onPress={() => setQuantity(value => Math.min(99, value + 1))}
        />
      </MRow>

      <MRow style={{ flexWrap: 'wrap' }}>
        <T tone="label">{menuLabel('unitPrice', language)}</T>
        <T>{money(unit, language)}</T>
      </MRow>
      <MRow style={{ flexWrap: 'wrap' }}>
        <T tone="label">{menuLabel('total', language)}</T>
        <T tone="heading">{money(total, language)}</T>
      </MRow>

      {validation.ok ? null : <T tone="caption" muted>{menuLabel('chooseRequired', language)}</T>}

      <MRow style={{ flexWrap: 'wrap' }}>
        <MButton
          label={submitLabel ?? menuLabel('addToCart', language)}
          disabled={!canAdd}
          onPress={() => onAdd(normalizeSelections(dish, selections), notes, quantity)}
        />
        <MButton label={menuLabel('back', language)} variant="ghost" onPress={onCancel} />
      </MRow>
    </MCard>
  );
}
