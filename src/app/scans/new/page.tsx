import NewScanClient from './NewScanClient';

export default async function NewScanPage({ searchParams }: { searchParams: Promise<{ from?: string | string[] }> }) {
    const { from } = await searchParams;
    return <NewScanClient copyFromScanId={typeof from === 'string' ? from : undefined} />;
}
