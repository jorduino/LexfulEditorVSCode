import { applyFixes, type Configuration, type LintError } from "markdownlint";
import { lint } from "markdownlint/sync";

// Fixing one problem can uncover another, so go round a few times.
const MAX_ROUNDS = 10;

export function findErrors(text: string, rules: Configuration): LintError[] {
  return lint({ strings: { document: text }, config: rules }).document ?? [];
}

/** Only some rules can be fixed automatically. The rest need a person to decide. */
export function isFixable(error: LintError): boolean {
  return Boolean(error.fixInfo);
}

/** Fixes a single problem. */
export function fixOne(text: string, error: LintError): string {
  return applyFixes(text, [error]);
}

/** Fixes everything that can be fixed, or only one rule if you give its id. */
export function fixAll(text: string, rules: Configuration, onlyRule?: string): string {
  let fixed = text;
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const errors = findErrors(fixed, rules).filter(
      (error) => isFixable(error) && (!onlyRule || error.ruleNames[0] === onlyRule),
    );
    const next = applyFixes(fixed, errors);
    if (next === fixed) {
      break;
    }
    fixed = next;
  }
  return fixed;
}

/** The lines that differ, so an edit can leave the rest of the document (and your cursor) alone. */
export function changedLines(before: string[], after: string[]): { start: number; end: number; lines: string[] } {
  const shortest = Math.min(before.length, after.length);
  let start = 0;
  while (start < shortest && before[start] === after[start]) {
    start += 1;
  }
  let same = 0;
  while (same < shortest - start && before.at(-1 - same) === after.at(-1 - same)) {
    same += 1;
  }
  return { start, end: before.length - same, lines: after.slice(start, after.length - same) };
}
