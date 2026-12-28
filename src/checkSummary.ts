/** Adds up what a check of many documents found. */
export class CheckSummary {
  documents = 0;
  documentsWithProblems = 0;
  problems = 0;
  private readonly rules = new Map<string, number>();

  /** Call this once per document, with the rule id of each problem in it. */
  add(ruleIds: string[]): void {
    this.documents += 1;
    this.documentsWithProblems += ruleIds.length > 0 ? 1 : 0;
    this.problems += ruleIds.length;
    for (const id of ruleIds) {
      this.rules.set(id, (this.rules.get(id) ?? 0) + 1);
    }
  }

  /** Every rule that was broken, most common first. */
  get byRule(): [id: string, count: number][] {
    return [...this.rules].sort(([idA, a], [idB, b]) => b - a || idA.localeCompare(idB));
  }

  toString(): string {
    if (this.problems === 0) {
      return `No problems in ${count(this.documents, "document")}.`;
    }
    const top = this.byRule.slice(0, 3).map(([id, total]) => `${id} (${total})`);
    return (
      `${count(this.problems, "problem")} in ${this.documentsWithProblems} of ` +
      `${count(this.documents, "document")}. Most common: ${top.join(", ")}.`
    );
  }
}

function count(total: number, word: string): string {
  return `${total} ${word}${total === 1 ? "" : "s"}`;
}
