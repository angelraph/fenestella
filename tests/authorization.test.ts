import { describe, expect, it } from "vitest";
import { bytesToHex, recoverMessageAddress, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { agentCallDigest, agentCallSignBytes, type AgentCall } from "@/lib/agent/authorization";
import { agentExecuteEvm } from "@/lib/agent/leash";

const KEY = `0x${"11".repeat(32)}` as Hex;
const agent = privateKeyToAccount(KEY);
const OWNER = "qor1072yq0ksuukxkym8d9r0mpr3upz4awf00u5ew7";
const RELAYER = "qor1qwa03dpa0as9kykh5mdqwqrcsf5e22lrt34rrk";
const call: AgentCall = {
  chainId: "qorechain-diana",
  account: OWNER,
  agent: agent.address,
  to: "0x51fb13cc0513f02cd16e98f9b4a9f233027c2551",
  value: "0",
  data: "0xf09751900000000000000000000000000000000000000000000000000000000000000004",
  gasLimit: 200_000,
  nonce: 7n,
  digestVersion: "v2",
};

describe("what the agent key signs", () => {
  it("is a readable text that names the call and ends with the digest", () => {
    const text = new TextDecoder().decode(agentCallSignBytes(call, "readable"));
    expect(text.split("\n")[0]).toBe("QoreChain authorization v1");
    expect(text).toContain("chain: qorechain-diana");
    expect(text).toContain(`account: ${OWNER}`);
    expect(text).toContain(`to: ${call.to}`);
    expect(text).toContain("nonce: 7");
    expect(text.endsWith(`digest: ${bytesToHex(agentCallDigest(call))}`)).toBe(true);
  });

  it("is the bare digest where the network still asks for that", () => {
    expect(agentCallSignBytes(call, "digest")).toEqual(agentCallDigest(call));
  });

  it("changes when any part of the call changes", () => {
    const base = bytesToHex(agentCallSignBytes(call, "readable"));
    for (const change of [{ nonce: 8n }, { gasLimit: 200_001 }, { value: "1" }, { to: `0x${"22".repeat(20)}` }, { account: RELAYER }]) {
      expect(bytesToHex(agentCallSignBytes({ ...call, ...change }, "readable"))).not.toBe(base);
    }
  });

  it.each(["readable", "digest"] as const)("matches what the hosted agent signs (%s)", async (form) => {
    const m = await agentExecuteEvm({
      agentPrivateKey: KEY,
      account: OWNER,
      relayer: RELAYER,
      chainId: call.chainId,
      to: call.to,
      data: call.data,
      nonce: call.nonce,
      digestVersion: "v2",
      authorizationForm: form,
    });
    const signature = bytesToHex((m.value as { signature: Uint8Array }).signature);
    const raw = (f: "readable" | "digest") => ({ message: { raw: bytesToHex(agentCallSignBytes(call, f)) }, signature });
    expect(await recoverMessageAddress(raw(form))).toBe(agent.address);
    expect(await recoverMessageAddress(raw(form === "readable" ? "digest" : "readable"))).not.toBe(agent.address);
  });
});
