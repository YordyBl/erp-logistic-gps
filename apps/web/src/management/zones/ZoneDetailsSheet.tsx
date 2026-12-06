import type { FormEvent } from 'react';

import { FormSheet } from '../../components/FormSheet.js';
import { SelectField, TextField } from '../../components/FormFields.js';
import { Button } from '../../components/ui/button.js';
import { FieldGroup } from '../../components/ui/field.js';
import { ZONE_COLORS } from './zones.js';

export interface ZoneDetailsForm {
  name: string;
  color: string;
  priority: string;
}

/** Nombre, color y prioridad de una zona, al crearla o al editarla. */
export function ZoneDetailsSheet({ open, creating, form, saving, error, onChange, onOpenChange, onSubmit }: {
  readonly open: boolean;
  readonly creating: boolean;
  readonly form: ZoneDetailsForm;
  readonly saving: boolean;
  readonly error: string | null;
  readonly onChange: (form: ZoneDetailsForm) => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const colorOptions = ZONE_COLORS.some((option) => option.value === form.color)
    ? ZONE_COLORS
    : [...ZONE_COLORS, { value: form.color, label: `Personalizado (${form.color})` }];

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title={creating ? 'Nueva zona' : 'Editar zona'}
      description={creating
        ? 'Se guarda como borrador. Los pedidos la usan recién cuando la publiques.'
        : 'El nombre, el color y la prioridad cambian al guardar.'}
      onSubmit={onSubmit}
      footer={(
        <>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button type="submit" disabled={saving}>{saving ? 'Guardando…' : creating ? 'Crear zona' : 'Guardar cambios'}</Button>
        </>
      )}
    >
      <FieldGroup>
        <TextField
          id="zone-name" label="Nombre" placeholder="Ej.: Moderna" required minLength={2} maxLength={60}
          value={form.name} onChange={(event) => onChange({ ...form, name: event.target.value })}
        />
        <SelectField
          id="zone-color" label="Color en el mapa" placeholder="Elige un color" value={form.color} options={colorOptions}
          onChange={(color) => onChange({ ...form, color })}
        />
        <TextField
          id="zone-priority" label="Prioridad" placeholder="Ej.: 1" type="number" inputMode="numeric" min={1} max={999} step={1} required
          value={form.priority} onChange={(event) => onChange({ ...form, priority: event.target.value })}
        />
        <p className="text-sm text-muted-foreground">
          Si dos zonas se solapan, un pedido en esa franja toma la de menor número: la 1 gana a la 2.
        </p>
        {error !== null && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </FieldGroup>
    </FormSheet>
  );
}
