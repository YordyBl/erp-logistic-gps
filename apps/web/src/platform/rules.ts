import { formatDateOnly } from '../lib/format.js';
import type { Company, Plan, PlanLimits } from './types.js';

/** Una empresa puede alargar su prueba hasta dos veces (RN-SUS-02). */
export const MAX_TRIAL_EXTENSIONS = 2;
export const TRIAL_EXTENSION_DAYS = [7, 14] as const;

const DAY_MS = 86_400_000;

/** Días que faltan hasta una fecha; 0 o menos si ya pasó. */
export function daysUntil(iso: string, now: number): number {
  return Math.ceil((Date.parse(iso) - now) / DAY_MS);
}

/** Día corriente desde una fecha: el mismo día es el día 1. */
export function dayNumberSince(iso: string, now: number): number {
  return Math.floor((now - Date.parse(iso)) / DAY_MS) + 1;
}

export type UsageTone = 'ok' | 'warning' | 'over';

/** Desde el 80 % se avisa; desde el 100 % se marca como pasado. */
export function usageTone(used: number, limit: number): UsageTone {
  const ratio = limit === 0 ? 1 : used / limit;
  if (ratio >= 1) return 'over';
  if (ratio >= 0.8) return 'warning';
  return 'ok';
}

export function usagePercent(used: number, limit: number): number {
  return limit === 0 ? 100 : Math.round((used / limit) * 100);
}

/** Pedidos que se aceptan con la tolerancia antes de bloquear (RN-PLA-05). */
export function orderCeiling(limits: PlanLimits): number {
  return Math.floor(limits.orders * (1 + limits.tolerancePercent / 100));
}

export function canExtendTrial(company: Company): boolean {
  return company.status === 'trial' && company.trial !== null && company.trial.extensionsUsed < MAX_TRIAL_EXTENSIONS;
}

const dayCount = (days: number) => `${days} ${days === 1 ? 'día' : 'días'}`;

export function companyStatusLabel(company: Company, now: number): string {
  switch (company.status) {
    case 'trial': {
      if (company.trial === null) return 'En prueba';
      const left = daysUntil(company.trial.endsAt, now);
      if (left <= 0) return 'Prueba vencida';
      return `${company.trial.extensionsUsed > 0 ? 'Prueba extendida' : 'En prueba'} · ${dayCount(left)}`;
    }
    case 'active': return 'Activa';
    case 'past_due': return company.billing.pastDueSince === null
      ? 'Pago vencido'
      : `Pago vencido · día ${dayNumberSince(company.billing.pastDueSince, now)}`;
    case 'read_only': return 'Solo lectura';
    case 'suspended': return 'Suspendida';
  }
}

/** Lo próximo que le pasa a la empresa, para la columna «Próximo hito». */
export function nextMilestone(company: Company, plan: Plan): string {
  const parts: string[] = [];
  switch (company.status) {
    case 'trial':
      if (company.trial !== null) {
        parts.push(`Fin de prueba ${formatDateOnly(company.trial.endsAt)}`);
        if (company.trialRequest !== null) parts.push('pidió más días');
        else if (company.trial.extensionsUsed > 0) parts.push(`prórroga ${company.trial.extensionsUsed} de ${MAX_TRIAL_EXTENSIONS}`);
      }
      break;
    case 'active':
      if (company.billing.nextChargeAt !== null) parts.push(`Cobro ${formatDateOnly(company.billing.nextChargeAt)}`);
      if (usageTone(company.usage.orders, plan.limits.orders) !== 'ok') {
        parts.push(`${usagePercent(company.usage.orders, plan.limits.orders)} % de pedidos`);
      }
      break;
    case 'past_due':
      if (company.billing.readOnlyAt !== null) parts.push(`Solo lectura el ${formatDateOnly(company.billing.readOnlyAt)}`);
      break;
    case 'read_only':
      if (company.billing.suspendAt !== null) parts.push(`Suspendida el ${formatDateOnly(company.billing.suspendAt)} si no paga`);
      break;
    case 'suspended':
      parts.push('Sin acceso hasta que pague');
      break;
  }
  return parts.length === 0 ? '—' : parts.join(' · ');
}

/** Pago vencido o desde el 90 % de los pedidos del plan. */
export function needsAttention(company: Company, plan: Plan): boolean {
  return company.status === 'past_due' || company.usage.orders >= plan.limits.orders * 0.9;
}

/** Lo que pagan al mes las empresas en un plan de pago que todavía operan. */
export function estimatedMonthlyRevenue(companies: readonly Company[], plans: readonly Plan[]): number {
  return companies.reduce((total, company) => {
    if (company.status !== 'active' && company.status !== 'past_due') return total;
    return total + (plans.find((plan) => plan.id === company.planId)?.monthlyPrice ?? 0);
  }, 0);
}

export const COMPANY_SEGMENTS = ['all', 'requests', 'trial', 'courier', 'pro', 'past_due', 'restricted'] as const;
export type CompanySegment = (typeof COMPANY_SEGMENTS)[number];

export function isCompanySegment(value: string): value is CompanySegment {
  return (COMPANY_SEGMENTS as readonly string[]).includes(value);
}

export function inSegment(company: Company, segment: CompanySegment): boolean {
  switch (segment) {
    case 'all': return true;
    case 'requests': return company.trialRequest !== null;
    case 'trial': return company.status === 'trial';
    case 'courier': return company.planId === 'courier';
    case 'pro': return company.planId === 'pro';
    case 'past_due': return company.status === 'past_due';
    case 'restricted': return company.status === 'read_only' || company.status === 'suspended';
  }
}

export function matchesCompanySearch(company: Company, query: string): boolean {
  const needle = query.trim().toLocaleLowerCase('es-PE');
  return needle === '' || company.name.toLocaleLowerCase('es-PE').includes(needle) || company.ruc.includes(needle);
}
