/**
 * Writes lib/generated/report-index.json: the blocks that hold an AgentReports
 * event, so the inbox does not search the chain from the first block.
 * It continues from the block it stopped at. Block numbers only; the reports
 * themselves are always read from the chain.
 *
 *   npx tsx scripts/gen-report-index.ts [--full]
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, http, parseAbiItem, type Hex } from "viem";
import deployments from "../deployments.testnet.json";
import { inLanes } from "../lib/agent/bills";
import { SPAN, type ReportIndex } from "../lib/agent/report-log";
import { NETWORKS } from "../lib/networks";

const OUT = "lib/generated/report-index.json";
const { address, block } = (deployments.contracts as Record<string, { address: string; block: string }>).AgentReports;
const client = createPublicClient({ transport: http(NETWORKS.testnet.evmRpc, { retryCount: 6, retryDelay: 500, timeout: 30_000 }) });
const event = parseAbiItem("event Report(address indexed owner, address indexed sender, bytes32 indexed ref, bytes envelope)");

const old: ReportIndex = existsSync(OUT) && !process.argv.includes("--full") ? JSON.parse(readFileSync(OUT, "utf8")) : { indexedTo: Number(block) - 1, reports: [] };
const head = Number(await client.getBlockNumber());
const spans: number[] = [];
for (let f = old.indexedTo + 1; f + SPAN - 1 <= head; f += SPAN) spans.push(f);
const found = (
  await inLanes(spans, 4, async (f) =>
    (await client.getLogs({ address: address as Hex, event, fromBlock: BigInt(f), toBlock: BigInt(f + SPAN - 1) })).map((l) => ({ block: Number(l.blockNumber), owner: l.args.owner!.toLowerCase() })),
  )
).flat();
const next: ReportIndex = { indexedTo: old.indexedTo + spans.length * SPAN, reports: [...old.reports, ...found] };
writeFileSync(OUT, JSON.stringify(next, null, 1) + "\n");
console.log(`${OUT}: ${next.reports.length} reports up to block ${next.indexedTo} (${spans.length} spans searched)`);
