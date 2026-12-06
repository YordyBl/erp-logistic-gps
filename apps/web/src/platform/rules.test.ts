import { describe, expect, it } from 'vitest';

import {
  canExtendTrial, companyStatusLabel, estimatedMonthlyRevenue, inSegment, matchesCompanySearch, needsAttention, orderCeiling, usageTone,
} from './rules.js';
import type { Company, Plan } from './types.js';

const NOW = Date.parse('2026-11-27T15:00:00.000Z');
const DAY = 86_400_000;
const iso = (days: number) => new Date(NOW + days * DAY).toISOString();

const PLAN: Plan = {
  id: 'courier', name: 'Courier', description: '', monthlyPrice: 290, trialDays: null, modules: {}, companyCount: 0,
  limits: { orders: 2000, tolerancePercent: 10, drivers: 15, webUsers: 5 },
};
const TRIAL_PLAN: Plan = { ...PLAN, id: 'trial', name: 'Prueba gratis', monthlyPrice: null, trialDays: 14 };

const COMPANY: Company = {
  id: 'c1', name: 'Envíos Rímac Express', ruc: '20605544332', createdAt: iso(-40), planId: 'courier', status: 'active', trial: null,
  billing: { nextChargeAt: iso(4), pastDueSince: null, readOnlyAt: null, suspendAt: null },
  usage: { orders: 1000, drivers: 5, webUsers: 2 },
  admin: { name: 'Juan Ramos', email: 'juan@demo.pe', phone: '900 000 001' }, moduleOverrides: [], trialRequest: null,
};
const TRIAL: Company = { ...COMPANY, id: 'c2', planId: 'trial', status: 'trial', trial: { startedAt: iso(-11), endsAt: iso(3), extensionsUsed: 1 } };

describe('platform rules', () => {
  it('warns from 80 % of a limit and marks it over from 100 %', () => {
    expect(usageTone(1599, 2000)).toBe('ok');
    expect(usageTone(1600, 2000)).toBe('warning');
    expect(usageTone(2000, 2000)).toBe('over');
  });

  it('accepts orders up to the tolerance over the plan limit (RN-PLA-05)', () => {
    expect(orderCeiling({ orders: 300, tolerancePercent: 10, drivers: 3, webUsers: 2 })).toBe(330);
  });

  it('allows two trial extensions at most (RN-SUS-02)', () => {
    expect(canExtendTrial(TRIAL)).toBe(true);
    expect(canExtendTrial({ ...TRIAL, trial: { ...TRIAL.trial!, extensionsUsed: 2 } })).toBe(false);
    expect(canExtendTrial(COMPANY)).toBe(false);
  });

  it('labels the status with the days left or the day of the overdue payment', () => {
    expect(companyStatusLabel(TRIAL, NOW)).toBe('Prueba extendida · 3 días');
    expect(companyStatusLabel({ ...TRIAL, trial: { ...TRIAL.trial!, extensionsUsed: 0, endsAt: iso(1) } }, NOW)).toBe('En prueba · 1 día');
    expect(companyStatusLabel({ ...COMPANY, status: 'past_due', billing: { ...COMPANY.billing, pastDueSince: iso(-3) } }, NOW)).toBe('Pago vencido · día 4');
  });

  it('needs attention when the payment is overdue or orders reach 90 %', () => {
    expect(needsAttention(COMPANY, PLAN)).toBe(false);
    expect(needsAttention({ ...COMPANY, usage: { ...COMPANY.usage, orders: 1800 } }, PLAN)).toBe(true);
    expect(needsAttention({ ...COMPANY, status: 'past_due' }, PLAN)).toBe(true);
  });

  it('adds the monthly price of paying companies that still operate', () => {
    const companies = [COMPANY, { ...COMPANY, status: 'past_due' as const }, { ...COMPANY, status: 'read_only' as const }, TRIAL];
    expect(estimatedMonthlyRevenue(companies, [PLAN, TRIAL_PLAN])).toBe(580);
  });

  it('filters by segment and searches by name or RUC', () => {
    expect(inSegment(TRIAL, 'trial')).toBe(true);
    expect(inSegment(TRIAL, 'courier')).toBe(false);
    expect(inSegment({ ...COMPANY, trialRequest: { requestedAt: iso(0), requestedBy: 'x', message: 'y' } }, 'requests')).toBe(true);
    expect(inSegment({ ...COMPANY, status: 'suspended' }, 'restricted')).toBe(true);
    expect(matchesCompanySearch(COMPANY, 'rímac')).toBe(true);
    expect(matchesCompanySearch(COMPANY, '2060554')).toBe(true);
    expect(matchesCompanySearch(COMPANY, 'surco')).toBe(false);
  });
});
