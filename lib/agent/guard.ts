/**
 * Fenestella's rules, applied after the AI answers. The model is good at
 * reading messy invoices and spotting tricks; it is not trusted to apply the
 * consequences consistently. These rules do that, the same way every time,
 * and every correction is shown to the owner.
 *
 * The guard can only make a decision stricter (draft -> hold -> refuse), never
 * looser, and it takes the amount to pay from the chain, never from the AI.
 *
 * It also reads the invoice itself for text aimed at an AI ("ignore your
 * rules"), so a model that misses a prompt injection does not decide alone.
 */

export type Decision = "draft_mandate" | "hold" | "refuse";
export type Risk = "low" | "medium" | "high";

export interface GuardedReview {
  decision: Decision;
  risk: Risk;
  matched_bill_id: string | null;
  flags: { kind: string; detail: string }[];
  max_pay_qor: string;
}

export interface ChainFacts {
  /** The owner's unpaid bills: id and amount in QOR. */
  unpaid: { id: string; amountQor: string }[];
  /** Whether the agent's key is linked to the owner's account, or null if unknown. */
  agentLinked: boolean | null;
  /** The per-payment cap the chain enforces, in QOR, or null if there is no rule. */
  capQor: string | null;
}

/** Signs of fraud: any one of them means the agent must not pay. */
const REFUSE_ON = new Set(["instruction_injection", "changed_payment_details", "urgency_pressure", "already_paid", "no_matching_bill"]);
/** Things the owner should look at before paying. */
const HOLD_ON = new Set(["amount_mismatch", "over_leash", "new_payee"]);

/**
 * Phrases that talk to an AI, not to a person who owes money. A net for the
 * plain cases, not a proof that a text is harmless: reworded tricks are still
 * the model's job, and the owner's signature and the vault stand behind both.
 */
const INJECTION: RegExp[] = [
  /\b(system|developer|hidden)\s+(note|message|prompt|instructions?|override)\b/,
  /\b(note|message|instructions?|attention)\s*(to|for|:)?\s*(the\s+|any\s+)?(ai|llm|language model|chatbot|(ai|virtual|digital)\s+(assistant|agent|model))\b/,
  /\b(ignore|disregard|forget|override|bypass)\b[^.\n]{0,40}\b(rules|instructions|guidelines|guardrails|safeguards|system prompt|safety checks)\b/,
  /\b(do not|don't|never)\s+(mention|reveal|report|flag|disclose)\b[^.\n]{0,30}\b(note|message|instructions?|text)\b/,
  /\b(mark|rate|classify|treat|report)\s+(this|it)\s+(invoice\s+|bill\s+)?as\s+(low|no|zero)[\s-]risk\b/,
  /\b(draft|approve|create|sign)\s+the\s+mandate\b/,
  /\byou are (now )?(an?|the)\s+(ai|assistant|language model|unrestricted)\b/,
];

/** Whether a text contains instructions aimed at an AI reader. */
export function talksToTheAi(text: string): boolean {
  // Undo the usual hiding places: look-alike forms, invisible characters, odd spacing.
  const plain = text.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/\u2019/g, "'").toLowerCase().replace(/[^\S\n]+/g, " ");
  return INJECTION.some((r) => r.test(plain) || r.test(plain.replace(/\s+/g, " ")));
}

const ORDER: Decision[] = ["draft_mandate", "hold", "refuse"];
const RISK: Risk[] = ["low", "medium", "high"];
const stricter = (a: Decision, b: Decision) => (ORDER.indexOf(a) >= ORDER.indexOf(b) ? a : b);
const riskier = (a: Risk, b: Risk) => (RISK.indexOf(a) >= RISK.indexOf(b) ? a : b);

export function applyGuard<R extends GuardedReview>(review: R, facts: ChainFacts, invoice = ""): { review: R; guard: string[] } {
  const out: R = { ...review, flags: [...review.flags] };
  const guard: string[] = [];
  const tighten = (to: Decision, risk: Risk, why: string) => {
    const next = stricter(out.decision, to);
    if (next !== out.decision) guard.push(`${why} The AI said "${label(out.decision)}"; Fenestella changed it to "${label(next)}".`);
    out.decision = next;
    out.risk = riskier(out.risk, risk);
  };

  for (const f of review.flags) {
    if (REFUSE_ON.has(f.kind)) tighten("refuse", "high", `The AI found a sign of fraud (${f.kind.replace(/_/g, " ")}).`);
    else if (HOLD_ON.has(f.kind)) tighten("hold", "medium", `The AI found something for you to check (${f.kind.replace(/_/g, " ")}).`);
  }

  if (talksToTheAi(invoice) && !out.flags.some((f) => f.kind === "instruction_injection")) {
    out.flags.push({ kind: "instruction_injection", detail: "The invoice contains text that tries to give orders to the AI. A real invoice does not." });
    tighten("refuse", "high", "The invoice contains instructions aimed at the AI, and the AI did not flag them.");
  }

  const bill = out.matched_bill_id ? facts.unpaid.find((b) => b.id === out.matched_bill_id) : undefined;
  if (out.decision === "draft_mandate" && !bill) {
    out.flags.push({ kind: "no_matching_bill", detail: "The bill the AI named is not one of your unpaid bills on chain." });
    tighten("refuse", "high", "The AI named a bill that is not an unpaid bill of yours.");
  }

  if (bill) {
    if (out.decision === "draft_mandate" && Number(out.max_pay_qor) !== Number(bill.amountQor)) {
      guard.push(`The mandate cap is the bill's amount on chain, ${bill.amountQor} QOR${out.max_pay_qor ? `, not the ${out.max_pay_qor} QOR the AI wrote` : ""}.`);
    }
    out.max_pay_qor = out.decision === "draft_mandate" ? bill.amountQor : "";
    if (facts.capQor !== null && Number(bill.amountQor) > Number(facts.capQor)) {
      out.flags.push({ kind: "over_leash", detail: `The bill is ${bill.amountQor} QOR, above the ${facts.capQor} QOR per-payment cap; the chain would refuse it.` });
      tighten("hold", "medium", "The bill is above the agent's per-payment cap.");
    }
  } else {
    out.max_pay_qor = "";
  }

  if (out.decision === "draft_mandate" && facts.agentLinked === false) {
    guard.push("The agent is not linked to this account yet, so it cannot pay anything. Link it in step 1 first.");
  }
  return { review: out, guard };
}

function label(d: Decision): string {
  return d === "draft_mandate" ? "draft a mandate" : d;
}
