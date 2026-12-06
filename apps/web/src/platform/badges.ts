import type { Badge } from '../components/ui/badge.js';
import type { Company, PlanId } from './types.js';

type BadgeVariant = NonNullable<Parameters<typeof Badge>[0]['variant']>;

export const PLAN_BADGE: Record<PlanId, BadgeVariant> = { trial: 'warning', courier: 'info', pro: 'default' };

export function statusBadge(company: Company): BadgeVariant {
  switch (company.status) {
    case 'trial': return (company.trial?.extensionsUsed ?? 0) > 0 ? 'info' : 'warning';
    case 'active': return 'success';
    case 'past_due':
    case 'read_only': return 'destructive';
    case 'suspended': return 'secondary';
  }
}
