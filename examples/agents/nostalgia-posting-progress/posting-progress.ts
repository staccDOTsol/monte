/** Same shape as ExecutionProgress in nostalgia-board/lib/confidential-execution.ts. */
export type ExecutionProgress = { stage: string; completed: number; total: number; signature?: string; packet?: number; packets?: number };


/** Advance only after the whole current part confirms, never on proof setup. */
export function confirmedPostingPercent(step: ExecutionProgress, previous = 0): number {
  if (!step.packet || !step.packets || step.packets <= 0) return previous;
  const confirmed = step.completed === step.total && step.total > 0 ? step.packet : step.packet - 1;
  // The executor also emits a summary after each part. It must not undo a
  // confirmation already reported by the final transaction in that part.
  return Math.max(previous, Math.max(0, Math.min(100, Math.floor(confirmed * 100 / step.packets))));
}

export function formatPostingElapsed(elapsedMs: number): string {
  const seconds = Math.max(0, Math.floor(elapsedMs / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

