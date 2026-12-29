import { unstable_cache } from "next/cache";
import { NextResponse } from "next/server";
import { createPublicClient, http, parseAbiItem } from "viem";
import { NETWORKS } from "@/lib/networks";
import { agentIdentity, REPORT_PURPOSE, REPORTS } from "@/lib/agent/reports";
import { reportsFor, searchStretch, type ReportLog } from "@/lib/agent/report-log";
import { labInternals } from "@/lib/agent/server";
import index from "@/lib/generated/report-index.json";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const net = NETWORKS.testnet;
const EVENT = parseAbiItem("event Report(address indexed owner, address indexed sender, bytes32 indexed ref, bytes envelope)");
const client = createPublicClient({ transport: http(net.evmRpc, { batch: { batchSize: 5, wait: 5 }, retryCount: 5, retryDelay: 300, timeout: 20_000 }) });

async function search(from: number, to: number): Promise<ReportLog[]> {
  const logs = await client.getLogs({ address: REPORTS, event: EVENT, fromBlock: BigInt(from), toBlock: BigInt(to) });
  return logs.map((l) => ({
    owner: l.args.owner?.toLowerCase() ?? "",
    sender: l.args.sender?.toLowerCase() ?? "",
    ref: l.args.ref ?? "",
    envelope: l.args.envelope ?? "0x",
    tx: l.transactionHash,
    block: Number(l.blockNumber),
  }));
}
/** Finished blocks never change, so a finished stretch is searched once. */
const finished = unstable_cache((from: number, to: number) => searchStretch(search, from, to), ["agent-reports", REPORTS]);

/**
 * GET ?ownerEvm=0x…: the sealed reports posted to this owner, newest first,
 * and the agent identity's post-quantum public key as the chain stores it, so
 * the owner's browser can open each report and check who signed it.
 */
export async function GET(request: Request) {
  const ownerEvm = new URL(request.url).searchParams.get("ownerEvm") ?? "";
  if (!/^0x[0-9a-fA-F]{40}$/.test(ownerEvm)) return NextResponse.json({ error: "A 0x address is needed." }, { status: 400 });
  try {
    const { agentKey } = await labInternals.keys();
    const id = await agentIdentity(agentKey);
    const pq = (await (await fetch(`${net.rest}/qorechain/pqc/v1/account/${id.address}`, { cache: "no-store" })).json()) as { found?: boolean; account?: { public_key?: string } };
    const head = Number(await client.getBlockNumber());
    const logs = await reportsFor({ owner: ownerEvm, sender: id.evmAddress, head, index, search, finished });
    const reports = logs.map((l) => ({ tx: l.tx, block: String(l.block), ref: l.ref, envelope: l.envelope }));
    return NextResponse.json(
      {
        purpose: REPORT_PURPOSE,
        contract: REPORTS,
        agent: { address: id.address, evm: id.evmAddress.toLowerCase(), pqPublicKey: pq.found ? pq.account?.public_key ?? null : null },
        reports,
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Reports are unavailable." }, { status: 503 });
  }
}
