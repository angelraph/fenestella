import { authorizationText, evmAuthorizationView, evmAuthSignBytes, evmAuthSignBytesV2, type AuthorizationForm } from "@qorechain/sdk";
import { hexToBytes, type Hex } from "viem";

/**
 * What a linked agent key signs to authorise one contract call.
 *
 * Until December 2026 the chain verified a bare 32-byte digest. It now asks a
 * 20-byte address key for a readable text (action, chain, account, contract,
 * value, gas, nonce) that ends with that digest, and refuses the digest alone.
 * Which one applies is the network's own switch: read it with
 * `resolveAuthorizationForm`, never guess it.
 */
export interface AgentCall {
  chainId: string;
  /** The owner's qor1 account the key is linked to. */
  account: string;
  /** The agent key's 0x address. */
  agent: Hex;
  to: string;
  /** In aqor (wei), as a decimal string. */
  value: string;
  data: Hex;
  gasLimit: number;
  nonce: bigint;
  digestVersion: "v1" | "v2";
}

export function agentCallDigest(c: AgentCall): Uint8Array {
  const fields = { chainId: c.chainId, account: c.account, pubkey: hexToBytes(c.agent), to: c.to, value: c.value, data: hexToBytes(c.data), nonce: c.nonce };
  return c.digestVersion === "v2" ? evmAuthSignBytesV2({ ...fields, gasLimit: c.gasLimit }) : evmAuthSignBytes(fields);
}

/** The exact bytes the agent key signs with `personal_sign`. */
export function agentCallSignBytes(c: AgentCall, form: AuthorizationForm): Uint8Array {
  const digest = agentCallDigest(c);
  if (form === "digest") return digest;
  const view = evmAuthorizationView({ to: c.to, value: c.value, data: hexToBytes(c.data), gasLimit: c.gasLimit, nonce: c.nonce });
  return new TextEncoder().encode(authorizationText({ view, chainId: c.chainId, account: c.account, digest }));
}
