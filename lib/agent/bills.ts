import type { Hex } from "viem";
import { VAULT, VAULT_ABI } from "./vault";

/**
 * The vault's bills, read from the vault itself.
 *
 * The contract numbers its bills from 0 and never removes one, so the list is
 * `billCount()` and `billOf(id)`. Searching the chain's history for
 * `BillCreated` events gave the same answer, but the testnet answers that for
 * 10,000 blocks at a time, so it took longer every day.
 */

/** One page is one HTTP request when the client batches its calls. */
export const BILL_PAGE = 50;
/** How many requests run at once; the testnet refuses crowds. */
const LANES = 4;

/** What never changes about a bill. JSON-safe, so a page can be cached. */
export interface BillFact {
  id: string;
  owner: string;
  payee: string;
}

export interface Bill extends BillFact {
  amount: bigint;
  paid: boolean;
}

/** The two calls needed, so tests can stand in for the chain. */
export interface BillReader {
  count(): Promise<bigint>;
  bill(id: bigint): Promise<{ owner: string; payee: string; amount: bigint; paid: boolean }>;
}

/** The part of a viem public client used here. */
interface ContractReader {
  readContract(args: { address: Hex; abi: typeof VAULT_ABI; functionName: "billCount" | "billOf"; args?: readonly [bigint] }): Promise<unknown>;
}

export function vaultReader(client: unknown): BillReader {
  const c = client as ContractReader;
  return {
    count: () => c.readContract({ address: VAULT, abi: VAULT_ABI, functionName: "billCount" }) as Promise<bigint>,
    bill: (id) => c.readContract({ address: VAULT, abi: VAULT_ABI, functionName: "billOf", args: [id] }) as ReturnType<BillReader["bill"]>,
  };
}

/** Run `work` over `items`, at most `lanes` at a time, keeping the order. */
export async function inLanes<T, R>(items: T[], lanes: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await work(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(lanes, items.length) }, lane));
  return out;
}

/** The facts of bills `from` to `to`, both included. */
export async function readFacts(reader: BillReader, from: number, to: number): Promise<BillFact[]> {
  const ids = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  return Promise.all(
    ids.map(async (id) => {
      const b = await reader.bill(BigInt(id));
      return { id: String(id), owner: b.owner.toLowerCase(), payee: b.payee.toLowerCase() };
    }),
  );
}

/**
 * The facts of every bill. A full page can never change, so it goes through
 * `fullPage`, which may answer from a cache; the last, growing page is always
 * read from the chain.
 */
export async function allFacts(reader: BillReader, fullPage = (from: number, to: number) => readFacts(reader, from, to)): Promise<BillFact[]> {
  const count = Number(await reader.count());
  const pages: [number, number][] = [];
  for (let from = 0; from < count; from += BILL_PAGE) pages.push([from, Math.min(from + BILL_PAGE, count) - 1]);
  const read = await inLanes(pages, LANES, ([from, to]) => (to - from + 1 === BILL_PAGE ? fullPage(from, to) : readFacts(reader, from, to)));
  return read.flat();
}

/** Every bill addressed to `owner`, newest first. Whether it is paid is read now, never from a cache. */
export async function billsOfOwner(reader: BillReader, owner: string, fullPage?: (from: number, to: number) => Promise<BillFact[]>): Promise<Bill[]> {
  const mine = (await allFacts(reader, fullPage)).filter((f) => f.owner === owner.toLowerCase()).reverse();
  return inLanes(mine, BILL_PAGE, async (f) => {
    const b = await reader.bill(BigInt(f.id));
    return { ...f, amount: b.amount, paid: b.paid };
  });
}
