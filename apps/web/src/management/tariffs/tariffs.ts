import type { TariffSurcharges, TariffVersion, TariffVersionStage, TariffZonePrices } from '../../api/client.js';

export type PriceField = Exclude<keyof TariffZonePrices, 'zoneId'>;

/** Rangos fijos para todos los couriers (RN-TAR-01). */
export const PRICE_COLUMNS: readonly { readonly field: PriceField; readonly label: string }[] = [
  { field: 'upTo1KgCents', label: 'Hasta 1 kg' },
  { field: 'upTo3KgCents', label: '1–3 kg' },
  { field: 'upTo5KgCents', label: '3–5 kg' },
  { field: 'upTo10KgCents', label: '5–10 kg' },
  { field: 'extraKgCents', label: 'Kg adicional' },
];

export const STAGE_LABELS: Record<TariffVersionStage, string> = {
  DRAFT: 'Borrador',
  SCHEDULED: 'Programada',
  CURRENT: 'Vigente',
  ARCHIVED: 'Archivada',
};

export const STAGE_BADGES: Record<TariffVersionStage, 'warning' | 'info' | 'success' | 'secondary'> = {
  DRAFT: 'warning',
  SCHEDULED: 'info',
  CURRENT: 'success',
  ARCHIVED: 'secondary',
};

const SOLES = new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN' });

/** «S/ 11.00». */
export function formatSoles(cents: number): string {
  return SOLES.format(cents / 100);
}

/** Lo que se escribe en la celda: «11.00», o vacío si no hay precio. */
export function centsToText(cents: number | null): string {
  return cents === null ? '' : (cents / 100).toFixed(2);
}

const PRICE_TEXT = /^\d{1,5}([.,]\d{1,2})?$/;

/**
 * «11», «11.5» o «11,50» → 1150 céntimos; vacío → null; otra cosa → undefined (inválido). Sirve igual
 * para porcentajes: «2.5» % → 250 puntos básicos.
 */
export function textToCents(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  if (!PRICE_TEXT.test(trimmed)) return undefined;
  return Math.round(Number(trimmed.replace(',', '.')) * 100);
}

/** Lo que se edita: el texto de cada celda por zona. */
export type PriceDraft = Readonly<Record<string, Readonly<Record<PriceField, string>>>>;

export function toPriceDraft(prices: readonly TariffZonePrices[]): PriceDraft {
  return Object.fromEntries(prices.map((row) => [
    row.zoneId,
    Object.fromEntries(PRICE_COLUMNS.map(({ field }) => [field, centsToText(row[field])])) as Record<PriceField, string>,
  ]));
}

/** Las filas que se envían; null si alguna celda no es un precio. Las zonas sin ningún precio no se envían. */
export function fromPriceDraft(draft: PriceDraft): TariffZonePrices[] | null {
  const rows: TariffZonePrices[] = [];
  for (const [zoneId, cells] of Object.entries(draft)) {
    const values = PRICE_COLUMNS.map(({ field }) => [field, textToCents(cells[field])] as const);
    if (values.some(([, value]) => value === undefined)) return null;
    if (values.every(([, value]) => value === null)) continue;
    rows.push({ zoneId, ...Object.fromEntries(values) } as TariffZonePrices);
  }
  return rows;
}

/** La última versión publicada (vigente o programada): la que copia un borrador nuevo. */
export function latestPublished(versions: readonly TariffVersion[]): TariffVersion | null {
  return versions
    .filter((version) => version.stage !== 'DRAFT')
    .reduce<TariffVersion | null>((latest, version) => (latest === null || version.number > latest.number ? version : latest), null);
}

/** «Hoy» en Lima como `YYYY-MM-DD`, el mínimo para publicar. */
export function limaToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(now);
}

export type SurchargeField = keyof TariffSurcharges;

/** Los recargos del lienzo, en su orden. `percent`: se escribe en %; si no, en soles. */
export const SURCHARGE_ROWS: readonly {
  readonly field: SurchargeField;
  readonly name: string;
  readonly when: string;
  readonly unit: string;
  readonly percent: boolean;
}[] = [
  { field: 'codPercentBp', name: 'Comisión de contraentrega', when: 'Sobre el monto cobrado en la puerta', unit: '% del cobro', percent: true },
  { field: 'codMinimumCents', name: 'Mínimo de la comisión', when: 'Si el porcentaje da menos, se cobra este monto', unit: 'S/ por pedido', percent: false },
  { field: 'retryPercentBp', name: 'Reintento', when: 'Segunda visita por novedad del destinatario', unit: '% del flete base', percent: true },
  { field: 'returnPercentBp', name: 'Devolución al emprendedor', when: 'Retorno del paquete al almacén o a la tienda', unit: '% del flete base', percent: true },
  { field: 'outOfWindowCents', name: 'Fuera de franja', when: 'El emprendedor pide una hora exacta', unit: 'S/ por pedido', percent: false },
  { field: 'fragileCents', name: 'Paquete frágil', when: 'Marcado como frágil en el pedido', unit: 'S/ por pedido', percent: false },
  { field: 'sameDayCents', name: 'Mismo día', when: 'Pedido creado antes de las 12:00', unit: 'S/ por pedido', percent: false },
];

export type SurchargeDraft = Readonly<Record<SurchargeField, string>>;

export function toSurchargeDraft(surcharges: TariffSurcharges): SurchargeDraft {
  return Object.fromEntries(SURCHARGE_ROWS.map(({ field }) => [field, centsToText(surcharges[field])])) as Record<SurchargeField, string>;
}

/** Lo que se envía; null si algún valor no es un número o un porcentaje pasa de 100. */
export function fromSurchargeDraft(draft: SurchargeDraft): TariffSurcharges | null {
  const entries = SURCHARGE_ROWS.map(({ field, percent }) => {
    const value = textToCents(draft[field]);
    return [field, value === undefined || (percent && value !== null && value > 10_000) ? undefined : value] as const;
  });
  return entries.some(([, value]) => value === undefined) ? null : Object.fromEntries(entries) as unknown as TariffSurcharges;
}
