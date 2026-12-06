import { useState, type FormEvent } from 'react';

import { ApiError, type ApiClient, type CoverageZone, type FreightQuote, type TariffVersion } from '../../api/client.js';
import { Button } from '../../components/ui/button.js';
import { Field, FieldLabel } from '../../components/ui/field.js';
import { Input } from '../../components/ui/input.js';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select.js';
import { formatSoles, textToCents } from './tariffs.js';

const RANGE_LABELS: Record<FreightQuote['bracketUpToKg'], string> = { 1: 'hasta 1 kg', 3: '1–3 kg', 5: '3–5 kg', 10: '5–10 kg' };
const KG = new Intl.NumberFormat('es-PE', { maximumFractionDigits: 1 });

interface Result {
  readonly label: string;
  readonly quote: FreightQuote | null;
  readonly problem: string | null;
}

/** «Simular un flete»: el flete de un paquete con la versión vigente y, si hay, con el borrador. */
export function FreightSimulator({ client, zones, current, draft, unsaved }: {
  readonly client: Pick<ApiClient, 'quoteFreight'>;
  readonly zones: readonly CoverageZone[];
  readonly current: TariffVersion | null;
  readonly draft: TariffVersion | null;
  /** El borrador tiene cambios sin guardar: la simulación usa lo guardado. */
  readonly unsaved: boolean;
}) {
  const [zoneId, setZoneId] = useState('');
  const [weight, setWeight] = useState('');
  const [codAmount, setCodAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<readonly Result[]>([]);
  const [busy, setBusy] = useState(false);

  async function simulate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const weightKg = Number(weight.trim().replace(',', '.'));
    if (zoneId === '') return setError('Elige la zona del destino.');
    if (!Number.isFinite(weightKg) || weightKg <= 0 || weightKg > 500) return setError('Escribe un peso entre 0.1 y 500 kg.');
    const codAmountCents = textToCents(codAmount);
    if (codAmountCents === undefined) return setError('Escribe el monto a cobrar como 100 o 100.50, o déjalo vacío.');
    setError(null);
    setBusy(true);
    const versions = [
      ...(draft === null ? [] : [{ label: `Borrador · versión ${draft.number}`, versionId: draft.id }]),
      ...(current === null ? [] : [{ label: `Vigente · versión ${current.number}`, versionId: current.id }]),
    ];
    try {
      setResults(await Promise.all(versions.map(async ({ label, versionId }): Promise<Result> => {
        try {
          const input = { zoneId, weightKg, versionId, ...(codAmountCents === null ? {} : { codAmountCents }) };
          return { label, quote: await client.quoteFreight(input), problem: null };
        } catch (cause) {
          if (cause instanceof ApiError && cause.status === 409) {
            return { label, quote: null, problem: 'Esta versión no tiene precio para esa zona y peso, o le falta la comisión de contraentrega.' };
          }
          throw cause;
        }
      })));
    } catch {
      setError('No se pudo calcular el flete. Inténtalo de nuevo.');
    } finally {
      setBusy(false);
    }
  }

  if (current === null && draft === null) {
    return <p className="text-sm text-muted-foreground">Crea el primer tarifario para simular fletes.</p>;
  }

  return (
    <form className="flex flex-col gap-4" aria-label="Simular un flete" onSubmit={(event) => void simulate(event)}>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_7rem_8rem]">
        <Field>
          <FieldLabel htmlFor="simulate-zone">Zona del destino</FieldLabel>
          <Select value={zoneId} onValueChange={setZoneId}>
            <SelectTrigger id="simulate-zone" className="w-full"><SelectValue placeholder="Elige una zona" /></SelectTrigger>
            <SelectContent position="popper">
              {zones.map((zone) => <SelectItem key={zone.id} value={zone.id}>{zone.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor="simulate-weight">Peso (kg)</FieldLabel>
          <Input id="simulate-weight" inputMode="decimal" placeholder="Ej. 6.4" value={weight}
            onChange={(event) => setWeight(event.target.value)} />
        </Field>
        <Field>
          <FieldLabel htmlFor="simulate-cod">Cobrar (S/)</FieldLabel>
          <Input id="simulate-cod" inputMode="decimal" placeholder="Sin cobro" value={codAmount}
            onChange={(event) => setCodAmount(event.target.value)} />
        </Field>
      </div>
      <Button type="submit" disabled={busy} className="self-start">{busy ? 'Calculando…' : 'Calcular flete'}</Button>
      {unsaved && <p className="text-xs text-muted-foreground">El borrador se simula con lo último que guardaste.</p>}
      {error !== null && <p role="alert" className="text-sm text-destructive">{error}</p>}

      {results.map(({ label, quote, problem }) => (
        <section key={label} className="flex flex-col gap-1.5 border-t pt-3 text-sm" aria-label={label}>
          <h3 className="font-medium">{label}</h3>
          {quote === null ? <p className="text-muted-foreground">{problem}</p> : (
            <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 tabular-nums">
              <dt className="text-muted-foreground">Peso facturable</dt><dd className="text-right">{KG.format(quote.billableWeightKg)} kg</dd>
              <dt className="text-muted-foreground">Base {RANGE_LABELS[quote.bracketUpToKg]}</dt><dd className="text-right">{formatSoles(quote.baseCents)}</dd>
              {quote.extraKg > 0 && (
                <><dt className="text-muted-foreground">{quote.extraKg} kg adicional{quote.extraKg === 1 ? '' : 'es'}</dt><dd className="text-right">{formatSoles(quote.extraCents)}</dd></>
              )}
              {quote.codCents > 0 && (
                <><dt className="text-muted-foreground">Comisión de contraentrega</dt><dd className="text-right">{formatSoles(quote.codCents)}</dd></>
              )}
              <dt className="font-medium">Flete total</dt><dd className="text-right font-semibold">{formatSoles(quote.totalCents)}</dd>
            </dl>
          )}
        </section>
      ))}
      <p className="text-xs text-muted-foreground">El pedido guarda la versión con la que se confirmó.</p>
    </form>
  );
}
