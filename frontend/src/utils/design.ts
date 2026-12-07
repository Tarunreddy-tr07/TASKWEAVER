// Design system tokens and utilities (Clean White & Indigo Intelligence theme)
export const colors = {
  bg: '#F8FAFC',
  sidebar: '#FFFFFF',
  card: '#FFFFFF',
  cardHover: '#F1F5F9',
  primary: '#4F46E5',
  primaryDark: '#4338CA',
  secondary: '#0284C7',
  success: '#059669',
  warning: '#D97706',
  danger: '#DC2626',
  text: '#0F172A',
  textSecondary: '#64748B',
  border: '#E2E8F0',
} as const;

export const riskColors = {
  low: '#059669',
  moderate: '#D97706',
  high: '#EA580C',
  critical: '#DC2626',
} as const;

export const statusColors: Record<string, string> = {
  not_started: '#64748B',
  in_progress: '#0284C7',
  completed: '#059669',
  blocked: '#DC2626',
  delayed: '#D97706',
};

export const priorityColors: Record<string, string> = {
  low: '#059669',
  medium: '#0284C7',
  high: '#D97706',
  critical: '#DC2626',
};

export function cn(...classes: (string | undefined | null | false)[]): string {
  return classes.filter(Boolean).join(' ');
}

export function getRiskLevel(probability: number): 'low' | 'moderate' | 'high' | 'critical' {
  if (probability <= 0.25) return 'low';
  if (probability <= 0.50) return 'moderate';
  if (probability <= 0.75) return 'high';
  return 'critical';
}

export function getRiskColor(probability: number): string {
  return riskColors[getRiskLevel(probability)];
}

export function formatDate(date: string | Date | undefined | null): string {
  if (!date) return '—';
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function formatDuration(days: number): string {
  if (days === 1) return '1 day';
  if (days < 7) return `${days} days`;
  const weeks = Math.floor(days / 7);
  const rem = days % 7;
  if (rem === 0) return `${weeks}w`;
  return `${weeks}w ${rem}d`;
}

export function getDaysDiff(date1: string | Date, date2: string | Date): number {
  const d1 = new Date(date1);
  const d2 = new Date(date2);
  return Math.round((d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24));
}
