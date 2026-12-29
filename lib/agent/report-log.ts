import { inLanes } from "./bills";

/**
 * Finding an owner's sealed reports without reading the whole chain each time.
 *
 * AgentReports only emits events, and the testnet searches 10,000 blocks a
 * call, so a search from the first block grows every day. Three parts instead:
 *  1. lib/generated/report-index.json lists the blocks that hold a report, up
 *     to `indexedTo` (scripts/gen-report-index.ts writes it);
 *  2. finished stretches after that are searched once and may be cached;
 *  3. only the newest stretch is searched on every call.
 * The index holds block numbers only. Every report is still read from the
 * chain, and the owner's browser still checks its signature.
 */
export const SPAN = 10_000;
export const STRETCH = 100_000;
/** Spans searched at once inside a stretch. */
const LANES = 5;

export interface ReportLog {
  owner: string;
  sender: string;
  ref: string;
  envelope: string;
  tx: string;
  block: number;
}
export interface ReportIndex {
  indexedTo: number;
  reports: { block: number; owner: string }[];
}
/** All reports from block `from` to `to`, both included; at most SPAN blocks. */
export type Search = (from: number, to: number) => Promise<ReportLog[]>;

export async function searchStretch(search: Search, from: number, to: number): Promise<ReportLog[]> {
  const spans: [number, number][] = [];
  for (let f = from; f <= to; f += SPAN) spans.push([f, Math.min(f + SPAN - 1, to)]);
  return (await inLanes(spans, LANES, ([f, t]) => search(f, t))).flat();
}

/** The owner's newest reports from `sender`, newest first. */
export async function reportsFor(opts: {
  owner: string;
  sender: string;
  head: number;
  index: ReportIndex;
  search: Search;
  /** Reads a finished stretch; may answer from a cache. */
  finished?: (from: number, to: number) => Promise<ReportLog[]>;
  limit?: number;
}): Promise<ReportLog[]> {
  const { head, index, search, limit = 20 } = opts;
  const owner = opts.owner.toLowerCase();
  const sender = opts.sender.toLowerCase();
  const finished = opts.finished ?? ((f: number, t: number) => searchStretch(search, f, t));

  const stretches: [number, number][] = [];
  for (let f = index.indexedTo + 1; f <= head; f += STRETCH) stretches.push([f, Math.min(f + STRETCH - 1, head)]);
  const recent = (await inLanes(stretches, 2, ([f, t]) => (t - f + 1 === STRETCH ? finished(f, t) : searchStretch(search, f, t)))).flat();
  const mine = (logs: ReportLog[]) => logs.filter((l) => l.owner === owner && l.sender === sender);

  const found = mine(recent);
  if (found.length < limit) {
    const blocks = [...new Set(index.reports.filter((r) => r.owner === owner).map((r) => r.block))].sort((a, b) => b - a).slice(0, limit - found.length);
    found.push(...mine((await inLanes(blocks, LANES, (b) => search(b, b))).flat()));
  }
  return found.sort((a, b) => b.block - a.block).slice(0, limit);
}
