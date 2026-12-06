import type { TariffSurcharges } from '../../api/client.js';
import { Input } from '../../components/ui/input.js';
import { SURCHARGE_ROWS, centsToText, textToCents, type SurchargeDraft, type SurchargeField } from './tariffs.js';

/**
 * Recargos y cobros adicionales (RN-TAR-04). Con `draft` se editan y, si cambian respecto de `base`,
 * muestran el valor anterior; sin borrador se ven los de `shown` en campos deshabilitados.
 */
export function SurchargesList({ shown, base, draft, onChange }: {
  readonly shown: TariffSurcharges | null;
  readonly base: TariffSurcharges | null;
  readonly draft: SurchargeDraft | null;
  readonly onChange: (field: SurchargeField, text: string) => void;
}) {
  return (
    <ul aria-label="Recargos y cobros adicionales">
      {SURCHARGE_ROWS.map(({ field, name, when, unit, percent }) => {
        const text = draft === null ? centsToText(shown?.[field] ?? null) : draft[field];
        const value = textToCents(text);
        const before = base?.[field] ?? null;
        const changed = draft !== null && before !== null && value !== undefined && value !== before;
        const invalid = value === undefined || (percent && value !== null && value > 10_000);
        return (
          <li key={field} className="grid grid-cols-[minmax(0,1fr)_6rem_7rem] items-center gap-3 border-b px-4 py-2.5 last:border-b-0">
            <span className="flex min-w-0 flex-col">
              <span className="font-medium">{name}</span>
              <span className="text-xs text-muted-foreground">{when}</span>
            </span>
            <span className="flex flex-col items-end">
              <Input
                inputMode="decimal" placeholder={percent ? '0' : '0.00'} value={text} disabled={draft === null}
                aria-label={name} aria-invalid={invalid || undefined} className="text-right tabular-nums"
                onChange={(event) => onChange(field, event.target.value)}
              />
              {changed && <span className="mt-1 text-xs text-muted-foreground">antes {centsToText(before)}</span>}
            </span>
            <span className="text-xs text-muted-foreground">{unit}</span>
          </li>
        );
      })}
    </ul>
  );
}
