export interface SaveCheck {
  /** The text about to be saved. */
  next: string;
  /** What Lexful has right now. */
  current: string;
  /** What Lexful had when this document was opened or last saved, if we know. */
  opened: string | undefined;
  /** What Lexful had when VS Code made its own check, a moment ago. */
  seenByVSCode: string | undefined;
}

export type SaveDecision = "save" | "already-saved" | "confirm-empty" | "confirm-overwrite";

/**
 * Decides whether a save can go straight to Lexful.
 *
 * VS Code warns by itself when a file changed underneath you, but only if the change
 * also altered the file's size. Swapping one digit of an IP address doesn't, so this
 * catches what VS Code misses, without asking twice about what it already caught.
 */
export function checkSave({ next, current, opened, seenByVSCode }: SaveCheck): SaveDecision {
  if (next === current) {
    return "already-saved";
  }

  const changedByOthers = !sameText(current, opened);
  const vsCodeAsked = opened !== undefined && current === seenByVSCode && size(current) !== size(opened);
  if (changedByOthers && !vsCodeAsked) {
    return "confirm-overwrite";
  }

  return next.trim() === "" && current.trim() !== "" ? "confirm-empty" : "save";
}

export function size(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

/** VS Code settles on one kind of line ending per file, so ignore that difference. */
export function sameText(a: string, b: string | undefined): boolean {
  return b !== undefined && a.replace(/\r\n/g, "\n") === b.replace(/\r\n/g, "\n");
}
