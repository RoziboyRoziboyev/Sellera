/** Bitta olingan paketda har do'konga navbat beramiz. Do'kon ichida FIFO saqlanadi. */
export function workspaceRounds<T extends { workspace_id: string }>(rows: readonly T[]): T[] {
  const counts = new Map<string, number>();
  const rounds: T[][] = [];
  for (const row of rows) {
    const turn = counts.get(row.workspace_id) ?? 0;
    (rounds[turn] ??= []).push(row);
    counts.set(row.workspace_id, turn + 1);
  }
  return rounds.flat();
}
