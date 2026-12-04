import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { isValidHash } from '@/lib/security/validation';
import { buildBlockMetadata, buildBreadcrumbJsonLd } from '@/lib/seo';
import { getBlockSummary } from '@/lib/seo-data';
import { getClient } from '@/lib/web3/provider';
import { JsonLd } from '../../components/JsonLd';
import BlockDetailClient from './BlockDetailClient';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ number: string }>;
}): Promise<Metadata> {
  const { number } = await params;
  const block = await getBlockSummary(number);
  return buildBlockMetadata(number, block ?? undefined);
}

export default async function BlockPage({ params }: { params: Promise<{ number: string }> }) {
  const { number } = await params;
  // A block hash names the same block as its number: one page per block, at the number. A hash
  // the node does not know stays here, and the page below reports that the block was not found.
  if (isValidHash(number)) {
    const block = await getClient()
      .getBlock({ blockHash: number as `0x${string}` })
      .catch(() => null);
    if (block?.number != null) redirect(`/block/${block.number}`);
  }
  const breadcrumb = buildBreadcrumbJsonLd([
    { name: 'Home', path: '/' },
    { name: 'Blocks', path: '/blocks' },
    { name: `Block #${number}`, path: `/block/${number}` },
  ]);
  return (
    <>
      <JsonLd data={breadcrumb} />
      <BlockDetailClient params={params} />
    </>
  );
}
