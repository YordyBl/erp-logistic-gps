import type { CSSProperties } from 'react';

import { Progress } from '../components/ui/progress.js';
import { usagePercent, usageTone, type UsageTone } from './rules.js';

const BAR_COLORS: Record<UsageTone, string> = {
  ok: 'var(--primary)',
  warning: 'var(--status-in-transit)',
  over: 'var(--destructive)',
};

/** Uso contra el límite del plan: verde, ámbar desde el 80 % y rojo desde el 100 %. */
export function UsageMeter({ used, limit, label, className }: {
  readonly used: number;
  readonly limit: number;
  /** Nombre accesible de la barra, por ejemplo «Pedidos de Rápido Sur». */
  readonly label: string;
  readonly className?: string;
}) {
  return (
    <Progress value={Math.min(100, usagePercent(used, limit))} aria-label={label} className={`[&_[data-slot=progress-indicator]]:bg-(--bar) ${className ?? ''}`}
      style={{ '--bar': BAR_COLORS[usageTone(used, limit)] } as CSSProperties} />
  );
}
