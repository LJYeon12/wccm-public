import { countChars, hasControlChars } from '@wccm/shared';
import { record, type ApiError } from '../../api/client';
import { commonItemMessages as text } from '../../api/messages';
import type { CommonItem, CommonItemsList } from '../../api/commonItems';
import type { Snapshot } from '../../api/useSaveFlow';

export type ItemRow = Omit<CommonItem, 'sortOrder'>;

export function toSnapshot(list: CommonItemsList): Snapshot<ItemRow[]> {
  const value = [...list.items]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map(({ id, name, linkedForms }) => ({ id, name, linkedForms }));
  return { value, version: list.version };
}

const limit = 10;
const nameKey = (name: string) => name.trim().toLowerCase();

export function nameError(value: string, otherKeys: ReadonlySet<string>): string | undefined {
  const length = countChars(value);
  if (hasControlChars(value)) return text.invalidCharacters;
  if (!length) return text.required;
  if (length > limit) return text.tooLong(length - limit);
  if (otherKeys.has(nameKey(value))) return text.duplicate;
}

const itemNameFieldPrefix = 'name:';
export const itemNameField = (id: string) => itemNameFieldPrefix + id;
export const isItemNameField = (field: string) => field.startsWith(itemNameFieldPrefix);

export function addNameError(value: string, rows: ItemRow[], dateName: string) {
  return nameError(value, new Set([dateName, ...rows.map((row) => row.name)].map(nameKey)));
}

export function validateNames(rows: ItemRow[], dateName: string): Record<string, string> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = nameKey(row.name);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const duplicates = new Set([nameKey(dateName)]);
  for (const [key, count] of counts) if (count > 1) duplicates.add(key);
  const errors: Record<string, string> = {};
  for (const row of rows) {
    const error = nameError(row.name, duplicates);
    if (error) errors[itemNameField(row.id)] = error;
  }
  return errors;
}

export function itemNameErrors(
  fields: Record<string, string>,
  error: ApiError,
  sent: ItemRow[],
  input: ItemRow[] | undefined,
): Record<string, string> {
  const errors = { ...fields };

  const validation = error.details['fields'];
  const reasons = new Map(
    (Array.isArray(validation) ? validation : []).map((value: unknown) => {
      const field = record(value);
      return [field['field'], field['reason']];
    }),
  );
  for (const field of Object.keys(fields)) {
    const index = /^items\[(\d+)\]\.name$/.exec(field)?.[1];
    if (index === undefined) continue;
    const row = sent[Number(index)];
    if (!row) continue;
    delete errors[field];
    if (input?.find((item) => item.id === row.id)?.name.trim() !== row.name) continue;
    const reason = reasons.get(field);
    errors[itemNameField(row.id)] =
      error.code === 'DUPLICATE_VALUE'
        ? text.duplicate
        : reason === 'required'
          ? text.required
          : reason === 'invalid_char'
            ? text.invalidCharacters
            : reason === 'too_long'
              ? text.tooLong(Math.max(1, countChars(row.name) - limit))
              : text.invalidName;
  }
  return errors;
}
