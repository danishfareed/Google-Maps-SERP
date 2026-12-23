import { Loader2 } from 'lucide-react';
import { Badge } from '@/components/ui';

const STATUSES: Record<string, { label: string; variant: 'success' | 'blue' | 'warning' | 'destructive' | 'default' }> = {
    COMPLETED: { label: 'Completed', variant: 'success' },
    RUNNING: { label: 'Running', variant: 'blue' },
    PENDING: { label: 'Waiting', variant: 'default' },
    STOPPED: { label: 'Stopped', variant: 'warning' },
    FAILED: { label: 'Failed', variant: 'destructive' },
};

export function StatusBadge({ status }: { status: string }) {
    const { label, variant } = STATUSES[status] ?? { label: status, variant: 'default' as const };
    return (
        <Badge variant={variant} className="gap-1">
            {status === 'RUNNING' && <Loader2 size={11} className="animate-spin" />}
            {label}
        </Badge>
    );
}
