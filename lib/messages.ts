import { closeEvmWindowMsg, openEvmWindowMsg } from "@qorechain/sdk";
import { normalizeWindowSpec, type WindowSpec } from "@fenestella/connect";
import type { ChainMessage } from "./signer/types";

/**
 * `MsgOpenEVMWindow` for a checked spec. Opening replaces any window already
 * stored. The SDK builds a window without a scope only when asked by name; the
 * form and the request page have already warned about a wide-open one by here.
 */
export function openWindowMessage(sender: string, spec: WindowSpec): ChainMessage {
  const n = normalizeWindowSpec(spec);
  const scoped = n.nativeOnly || n.allowedTargets.length > 0;
  return openEvmWindowMsg({
    sender,
    blocks: n.blocks,
    maxTxs: n.maxTxs,
    maxValue: n.maxValueUqor,
    ...(n.nativeOnly ? { nativeOnly: true } : {}),
    ...(n.allowedTargets.length > 0 ? { allowedTargets: n.allowedTargets } : {}),
    ...(scoped ? {} : { unscoped: true }),
  });
}

/** `MsgCloseEVMWindow`. The revocation takes effect in the same block. */
export function closeWindowMessage(sender: string): ChainMessage {
  return closeEvmWindowMsg(sender);
}
