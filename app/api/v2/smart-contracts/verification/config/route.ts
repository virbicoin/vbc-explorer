import { NextRequest } from 'next/server';
import { listReleaseLongVersions } from '@/lib/contract/compiler-cache';
import { EVM_VERSIONS } from '@/lib/contract/solc-utils';
import { BLOCKSCOUT_LICENSE_TYPES } from '@/lib/contract/verify';
import { json, v2Route } from '@/lib/api/v2/common';

// Blockscout API v2 - what contract verification takes here: the solc releases (newest first, as
// binaries.soliditylang.org lists them, limited by compiler.allowedVersions), the EVM versions,
// the two v2 verification routes (flattened-code, standard-input) and the license numbers.
// Vyper is not supported.
export async function GET(request: NextRequest) {
  return v2Route(request, async () => {
    return json({
      is_rust_verifier_microservice_enabled: false,
      license_types: BLOCKSCOUT_LICENSE_TYPES,
      solidity_compiler_versions: await listReleaseLongVersions().catch(() => []),
      solidity_evm_versions: ['default', ...EVM_VERSIONS],
      verification_options: ['flattened-code', 'standard-input'],
      vyper_compiler_versions: [],
      vyper_evm_versions: [],
    });
  });
}
