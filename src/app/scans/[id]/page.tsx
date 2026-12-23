import { ScanReport } from './ScanReport';

export default async function ScanReportPage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    return <ScanReport key={id} scanId={id} />;
}
