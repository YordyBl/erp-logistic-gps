import type { CoverageZone, TariffVersion } from '../../api/client.js';
import { Badge } from '../../components/ui/badge.js';
import { Input } from '../../components/ui/input.js';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table.js';
import { ZONE_STATUS_LABELS } from '../zones/zones.js';
import { PRICE_COLUMNS, centsToText, textToCents, type PriceDraft, type PriceField } from './tariffs.js';

/**
 * Flete base por zona y rango de peso. Con `draft` las celdas se editan y, si cambian respecto de
 * `base` (la versión que el borrador copió), muestran el precio anterior debajo.
 */
export function PriceMatrix({ zones, shown, base, draft, onChange }: {
  readonly zones: readonly CoverageZone[];
  /** La versión que se muestra cuando no se edita: la vigente, o la programada si aún no hay vigente. */
  readonly shown: TariffVersion | null;
  readonly base: TariffVersion | null;
  readonly draft: PriceDraft | null;
  readonly onChange: (zoneId: string, field: PriceField, text: string) => void;
}) {
  return (
    // Primera y última columna al mismo margen que el título de la card.
    <Table className="[&_tr>*:first-child]:pl-4 [&_tr>*:last-child]:pr-4">
      <TableHeader>
        <TableRow>
          <TableHead>Zona</TableHead>
          {PRICE_COLUMNS.map(({ field, label }) => <TableHead key={field} className="text-right">{label}</TableHead>)}
        </TableRow>
      </TableHeader>
      <TableBody>
        {zones.map((zone) => {
          const baseRow = base?.prices.find((row) => row.zoneId === zone.id);
          const shownRow = shown?.prices.find((row) => row.zoneId === zone.id);
          return (
            <TableRow key={zone.id}>
              <TableCell>
                <span className="flex items-center gap-2">
                  <span aria-hidden="true" className="size-3 shrink-0 rounded-sm" style={{ backgroundColor: zone.color }} />
                  <span className="font-medium">{zone.name}</span>
                  {zone.status !== 'ACTIVE' && <Badge variant="secondary">{ZONE_STATUS_LABELS[zone.status]}</Badge>}
                </span>
              </TableCell>
              {PRICE_COLUMNS.map(({ field, label }) => {
                if (draft === null) {
                  // Sin borrador la celda sigue siendo un campo, pero deshabilitado.
                  return (
                    <TableCell key={field} className="text-right align-top">
                      <Input
                        disabled placeholder="—" value={centsToText(shownRow?.[field] ?? null)}
                        aria-label={`${zone.name}, ${label}`} className="ml-auto w-24 text-right tabular-nums"
                      />
                    </TableCell>
                  );
                }
                const text = draft[zone.id]?.[field] ?? '';
                const cents = textToCents(text);
                const before = baseRow?.[field] ?? null;
                const changed = before !== null && cents !== undefined && cents !== before;
                return (
                  <TableCell key={field} className="text-right align-top">
                    <Input
                      inputMode="decimal" placeholder="0.00" value={text}
                      aria-label={`${zone.name}, ${label}`} aria-invalid={cents === undefined || undefined}
                      className="ml-auto w-24 text-right tabular-nums"
                      onChange={(event) => onChange(zone.id, field, event.target.value)}
                    />
                    {changed && <p className="mt-1 text-xs text-muted-foreground">antes {centsToText(before)}</p>}
                  </TableCell>
                );
              })}
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
