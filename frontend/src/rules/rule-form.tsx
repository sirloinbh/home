import { useId, useState } from 'react';

import type { RuleInput, RuleKind, SavedRule } from '../../../shared/contract';
import { BusyButton } from '../components/busy-button/busy-button';
import { ResponsiveModal } from '../components/responsive-modal/responsive-modal';
import { Button } from '../components/ui/button';
import { Checkbox } from '../components/ui/checkbox';
import { FieldError } from '../components/ui/field';
import { invalidProps } from '../components/ui/field-props';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { NativeSelect } from '../components/ui/native-select';
import { Notice } from '../components/ui/notice';
import { RequestError } from '../lib/api';
import { useApiMutation } from '../lib/query';
import { errorText } from '../lib/use-notice';
import {
  capitalized,
  fieldMessages,
  kindLabels,
  priorityLabels,
  readRule,
  ruleFields,
  startRule,
  toValues,
} from './rule-fields';
import { RULES_KEY } from './rules-data';

/** Adds a rule, or changes `rule`. The kind is chosen for a new rule only. Mount it with a `key` per opened rule. */
export function RuleForm({
  rule,
  kinds,
  onClose,
}: {
  rule: SavedRule | null;
  /** The kinds a new rule can have. */
  kinds: readonly RuleKind[];
  onClose: () => void;
}) {
  const id = useId();
  const [kind, setKind] = useState<RuleKind>(rule?.rule.kind ?? kinds[0] ?? 'weekly_target');
  const [values, setValues] = useState(() => toValues(rule?.rule ?? startRule(kind)));
  const [priority, setPriority] = useState(rule?.priority ?? 1);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useApiMutation<SavedRule, RuleInput>(
    (input) =>
      rule
        ? { path: `/api/rules/${rule.id}`, method: 'PUT', body: input }
        : { path: '/api/rules', body: input },
    {
      invalidate: [RULES_KEY],
      onSuccess: onClose,
      onError: (error) => setErrors(fieldMessages(error.fields)),
    },
  );
  const set = (name: string, value: string | boolean) =>
    setValues((previous) => ({ ...previous, [name]: value }));

  const submit = () => {
    if (save.isPending) return;
    const result = readRule(kind, values, { priority, enabled: rule?.enabled ?? true });
    if ('errors' in result) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    save.mutate(result.input);
  };
  // Field messages stand at their fields; anything else (offline, a second set of limits) is shown above the buttons.
  const failure =
    save.error && !(save.error instanceof RequestError && save.error.fields.length > 0)
      ? { kind: 'error' as const, text: errorText(save.error) }
      : undefined;

  return (
    <ResponsiveModal
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={rule ? `Edit ${kindLabels[kind].toLowerCase()}` : 'Add a rule'}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <BusyButton type="submit" form={`${id}-form`} busy={save.isPending} busyLabel="Saving">
            Save
          </BusyButton>
        </>
      }
    >
      <form
        id={`${id}-form`}
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {rule ? null : (
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-kind`}>Kind</Label>
            <NativeSelect
              id={`${id}-kind`}
              value={kind}
              onChange={(event) => {
                const next = event.target.value as RuleKind;
                setKind(next);
                setValues(toValues(startRule(next)));
                setErrors({});
              }}
            >
              {kinds.map((option) => (
                <option key={option} value={option}>
                  {kindLabels[option]}
                </option>
              ))}
            </NativeSelect>
          </div>
        )}
        {ruleFields[kind].map((field) => {
          const fieldId = `${id}-${field.name}`;
          const value = values[field.name] ?? '';
          const message = errors[field.name];
          if (field.type === 'check')
            return (
              <div key={field.name} className="flex min-h-10 items-center gap-3">
                <Checkbox
                  id={fieldId}
                  checked={value === true}
                  onCheckedChange={(checked) => set(field.name, checked === true)}
                />
                <Label htmlFor={fieldId}>{field.label}</Label>
              </div>
            );
          const shared = {
            id: fieldId,
            value: String(value),
            onChange: (event: { target: { value: string } }) => set(field.name, event.target.value),
            ...invalidProps(field.name, message),
          };
          return (
            <div key={field.name} className="flex flex-col gap-2">
              <Label htmlFor={fieldId}>{field.label}</Label>
              {field.type === 'choice' ? (
                <NativeSelect {...shared}>
                  {field.options.map((option) => (
                    <option key={option} value={option}>
                      {capitalized(option)}
                    </option>
                  ))}
                </NativeSelect>
              ) : field.type === 'number' ? (
                <Input {...shared} type="text" inputMode="numeric" />
              ) : (
                <Input {...shared} type={field.type === 'text' ? 'text' : 'time'} />
              )}
              <FieldError name={field.name}>{message}</FieldError>
            </div>
          );
        })}
        {kind === 'limits' ? null : (
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-priority`}>Priority</Label>
            <NativeSelect
              id={`${id}-priority`}
              value={priority}
              onChange={(event) => setPriority(Number(event.target.value))}
            >
              {priorityLabels.map((label, index) => (
                <option key={label} value={index}>
                  {label}
                </option>
              ))}
            </NativeSelect>
          </div>
        )}
        <Notice notice={failure} />
      </form>
    </ResponsiveModal>
  );
}
