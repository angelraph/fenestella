import { describe, expect, it } from "vitest";
import { allFacts, BILL_PAGE, billsOfOwner, inLanes, readFacts, type BillReader } from "@/lib/agent/bills";
import { reportsFor, SPAN, STRETCH, type ReportLog } from "@/lib/agent/report-log";

const OWNER = "0xAAaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const OTHER = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const AGENT = "0xcccccccccccccccccccccccccccccccccccccccc";

/** A vault with `n` bills, every third one addressed to OWNER. */
function vault(n: number) {
  const reads: number[] = [];
  const paid = new Set<number>();
  const reader: BillReader = {
    count: async () => BigInt(n),
    bill: async (id) => {
      reads.push(Number(id));
      return { owner: Number(id) % 3 === 0 ? OWNER : OTHER, payee: AGENT, amount: id + 1n, paid: paid.has(Number(id)) };
    },
  };
  return { reader, reads, paid };
}

describe("bills read from the vault", () => {
  it("finds every bill of the owner and no other, newest first", async () => {
    const bills = await billsOfOwner(vault(10).reader, OWNER.toLowerCase());
    expect(bills.map((b) => b.id)).toEqual(["9", "6", "3", "0"]);
    expect(bills[0].amount).toBe(10n);
  });

  it("handles a vault with no bills", async () => {
    expect(await billsOfOwner(vault(0).reader, OWNER)).toEqual([]);
  });

  it("asks the cache for full pages only, and reads the growing page itself", async () => {
    const v = vault(BILL_PAGE * 2 + 5);
    const pages: number[][] = [];
    const facts = await allFacts(v.reader, async (from, to) => {
      pages.push([from, to]);
      return readFacts(vault(BILL_PAGE * 2).reader, from, to);
    });
    expect(facts.map((f) => Number(f.id))).toEqual(Array.from({ length: BILL_PAGE * 2 + 5 }, (_, i) => i));
    expect(pages).toEqual([[0, BILL_PAGE - 1], [BILL_PAGE, BILL_PAGE * 2 - 1]]);
    expect(v.reads).toEqual([100, 101, 102, 103, 104]);
  });

  it("never takes 'paid' from a cached page", async () => {
    const v = vault(BILL_PAGE);
    const page = await readFacts(v.reader, 0, BILL_PAGE - 1);
    v.paid.add(3);
    const bills = await billsOfOwner(v.reader, OWNER, async () => page);
    expect(bills.find((b) => b.id === "3")?.paid).toBe(true);
    expect(bills.find((b) => b.id === "6")?.paid).toBe(false);
  });

  it("fails loudly when a bill cannot be read, rather than leaving it out", async () => {
    const { reader } = vault(5);
    const broken: BillReader = { ...reader, bill: async (id) => (id === 3n ? Promise.reject(new Error("busy")) : reader.bill(id)) };
    await expect(billsOfOwner(broken, OWNER)).rejects.toThrow("busy");
  });

  it("keeps to the number of requests allowed at once", async () => {
    let now = 0;
    let most = 0;
    const out = await inLanes([1, 2, 3, 4, 5, 6, 7], 3, async (x) => {
      most = Math.max(most, ++now);
      await new Promise((r) => setTimeout(r, 1));
      now--;
      return x * 2;
    });
    expect(most).toBe(3);
    expect(out).toEqual([2, 4, 6, 8, 10, 12, 14]);
  });
});

describe("the owner's reports", () => {
  const report = (block: number, owner = OWNER, sender = AGENT): ReportLog => ({ owner: owner.toLowerCase(), sender: sender.toLowerCase(), ref: "0x", envelope: "0x", tx: `0x${block}`, block });
  const chain = (logs: ReportLog[]) => {
    const calls: [number, number][] = [];
    return { calls, search: async (from: number, to: number) => (calls.push([from, to]), logs.filter((l) => l.block >= from && l.block <= to)) };
  };
  const indexedTo = 1_000_000;

  it("joins indexed and new reports, newest first, and leaves out other owners and senders", async () => {
    const head = indexedTo + STRETCH + 25_000;
    const logs = [report(500), report(900_000), report(900_001, OTHER), report(indexedTo + 5), report(indexedTo + STRETCH + 24_000), report(head, OWNER, OTHER)];
    const { search, calls } = chain(logs);
    const index = { indexedTo, reports: logs.filter((l) => l.block <= indexedTo).map(({ block, owner }) => ({ block, owner })) };
    const got = await reportsFor({ owner: OWNER, sender: AGENT, head, index, search });
    expect(got.map((r) => r.block)).toEqual([indexedTo + STRETCH + 24_000, indexedTo + 5, 900_000, 500]);
    expect(calls.every(([f, t]) => t - f < SPAN && t <= head)).toBe(true);
    expect(calls).toHaveLength(10 + 3 + 2);
  });

  it("caches finished stretches only", async () => {
    const { search } = chain([]);
    const asked: [number, number][] = [];
    const finished = async (f: number, t: number) => (asked.push([f, t]), []);
    await reportsFor({ owner: OWNER, sender: AGENT, head: indexedTo + STRETCH * 2 + 1, index: { indexedTo, reports: [] }, search, finished });
    expect(asked).toEqual([[indexedTo + 1, indexedTo + STRETCH], [indexedTo + STRETCH + 1, indexedTo + STRETCH * 2]]);
  });

  it("returns the newest ones up to the limit", async () => {
    const logs = Array.from({ length: 30 }, (_, i) => report(1000 + i));
    const { search, calls } = chain(logs);
    const got = await reportsFor({ owner: OWNER, sender: AGENT, head: indexedTo, index: { indexedTo, reports: logs.map(({ block, owner }) => ({ block, owner })) }, search, limit: 5 });
    expect(got.map((r) => r.block)).toEqual([1029, 1028, 1027, 1026, 1025]);
    expect(calls).toHaveLength(5);
  });
});
