import { Suspense } from 'react';
import type { Metadata } from 'next';
import { Web3Provider } from '@/lib/dex/providers';
import { InteractClient } from './InteractClient';

export const metadata: Metadata = {
  title: 'Contract Interaction',
  description: 'Read a contract, or send it a transaction from your wallet.',
};

export default function ContractInteractPage() {
  return (
    <Web3Provider>
      <Suspense fallback={null}>
        <InteractClient />
      </Suspense>
    </Web3Provider>
  );
}
