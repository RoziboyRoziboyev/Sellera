import { expect, it } from "vitest";
import { workspaceRounds } from "@/lib/outbox/workspace-rounds";

it("gives each workspace a turn before draining a large queue", () => {
  const batch = ["A", "A", "A", "B", "B", "C"].map((workspace_id, id) => ({ workspace_id, id }));
  const result = workspaceRounds(batch);
  expect(result.map((item) => item.id)).toEqual([0, 3, 5, 1, 4, 2]);
  expect(batch.map((item) => item.id)).toEqual([0, 1, 2, 3, 4, 5]);
  expect(workspaceRounds([])).toEqual([]);
});
