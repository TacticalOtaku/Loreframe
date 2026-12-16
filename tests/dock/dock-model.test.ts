import { describe, expect, it } from "vitest";
import {
  createStack,
  dissolveStack,
  emptyDockState,
  isPinnedUuid,
  moveEntryOrder,
  pinDocument,
  pinFolder,
  removeEntryById,
  renameStack,
  sanitizeDockState,
  sortWithMode,
  stackItemOnto,
  stepEntryOrder,
  toggleCollapsed,
  toggleFolderInheritance,
  toggleItemQuestView,
  unpinByUuid,
  unstackItem,
} from "../../src/dock/dock-model";

function seqId() {
  let n = 0;
  return () => String(++n);
}

describe("dock-model", () => {
  it("sanitizes corrupted data safely and keeps valid fields", () => {
    expect(sanitizeDockState(null)).toEqual(emptyDockState());
    const longName = "X".repeat(120);
    const cleaned = sanitizeDockState({
      pinnedOpen: true,
      sortMode: "recent",
      hideCompletedQuests: true,
      entries: [
        { kind: "item", id: "p1", uuid: "JournalEntry.a", docType: "JournalEntry", questView: true },
        { kind: "item", id: "bad", uuid: "" },
        {
          kind: "stack",
          id: "s1",
          name: ` ${longName} `,
          items: [{ kind: "item", id: "p2", uuid: "Actor.b", docType: "Actor", addedAt: 5 }],
        },
        {
          kind: "folder",
          id: "f1",
          uuid: "Folder.f1",
          collapsedFolders: ["Folder.sub", ""],
          inheritStructure: false,
          questOverrides: { "JournalEntry.q": false, "": true },
        },
      ],
    });

    expect(cleaned.pinnedOpen).toBe(true);
    expect(cleaned.sortMode).toBe("recent");
    expect(cleaned.hideCompletedQuests).toBe(true);
    expect(cleaned.entries).toHaveLength(3);
    expect(cleaned.entries[1]).toMatchObject({ kind: "stack", name: "X".repeat(80) });
    expect(cleaned.entries[2]).toMatchObject({
      kind: "folder",
      collapsedFolders: ["Folder.sub"],
      inheritStructure: false,
      questOverrides: { "JournalEntry.q": false },
    });
  });

  it("pins documents and folders without duplicating UUIDs", () => {
    const newId = seqId();
    let state = emptyDockState();
    const first = pinDocument(state, { uuid: "JournalEntry.1", docType: "JournalEntry" }, newId, 10);
    state = first.state;
    expect(first.added).toBe(true);
    expect(isPinnedUuid(state, "JournalEntry.1")).toBe(true);

    const dup = pinDocument(state, { uuid: "JournalEntry.1", docType: "JournalEntry" }, newId, 20);
    expect(dup.added).toBe(false);
    expect(dup.state).toBe(state);

    const folderRes = pinFolder(state, { uuid: "Folder.1", name: "Town" }, newId, 30);
    state = folderRes.state;
    expect(folderRes.added).toBe(true);
    expect(isPinnedUuid(state, "Folder.1")).toBe(true);

    state = unpinByUuid(state, "JournalEntry.1");
    expect(isPinnedUuid(state, "JournalEntry.1")).toBe(false);
    expect(isPinnedUuid(state, "Folder.1")).toBe(true);
  });

  it("stacks items together, unstacks, renames, and dissolves stacks", () => {
    const newId = seqId();
    let state = emptyDockState();
    const a = pinDocument(state, { uuid: "JournalEntry.a", docType: "JournalEntry" }, newId, 1);
    const b = pinDocument(a.state, { uuid: "Actor.b", docType: "Actor" }, newId, 2);
    const c = pinDocument(b.state, { uuid: "Item.c", docType: "Item" }, newId, 3);
    state = c.state;

    // Combine item A onto root item B -> creates a new stack.
    state = stackItemOnto(state, a.item.id, b.item.id, "Group", newId, 4);
    expect(state.entries).toHaveLength(2);
    const stack = state.entries[0]!;
    expect(stack.kind).toBe("stack");
    if (stack.kind === "stack") {
      expect(stack.items.map((i) => i.id)).toEqual([b.item.id, a.item.id]);
    }

    // Drag item C onto item A (inside stack) -> adds C to that stack.
    state = stackItemOnto(state, c.item.id, a.item.id, "Group", newId, 5);
    expect(state.entries).toHaveLength(1);
    state = renameStack(state, stack.id, "Main Quests");
    expect(state.entries[0]).toMatchObject({ name: "Main Quests" });

    // Unstack B back to root.
    state = unstackItem(state, b.item.id);
    expect(state.entries).toHaveLength(2);

    // Dissolve remaining stack.
    state = dissolveStack(state, stack.id);
    expect(state.entries.every((e) => e.kind === "item")).toBe(true);
    expect(state.entries).toHaveLength(3);

    // Empty stack creation & explicit removal.
    const created = createStack(state, "Notes", newId, 6);
    state = created.state;
    expect(state.entries.at(-1)).toMatchObject({ kind: "stack", name: "Notes", items: [] });
    state = removeEntryById(state, created.stack.id);
    expect(state.entries).toHaveLength(3);
  });

  it("reorders items manually, moves across stacks, and sorts deterministically", () => {
    const newId = seqId();
    let state = emptyDockState();
    const a = pinDocument(
      state,
      { uuid: "JournalEntry.a", docType: "JournalEntry", label: "Zebra" },
      newId,
      10,
    );
    const b = pinDocument(a.state, { uuid: "Actor.b", docType: "Actor", label: "Alpha" }, newId, 30);
    const s = createStack(b.state, "Stack", newId, 20);
    state = { ...s.state, sortMode: "name" };

    // Stepping switches sortMode to manual.
    state = stepEntryOrder(state, s.stack.id, -1);
    expect(state.sortMode).toBe("manual");
    expect(state.entries.map((e) => e.id)).toEqual([a.item.id, s.stack.id, b.item.id]);

    // Move B into stack before nothing -> appends to stack.
    state = moveEntryOrder(state, b.item.id, null, s.stack.id);
    expect(state.entries.map((e) => e.id)).toEqual([a.item.id, s.stack.id]);

    // Stacks cannot be dragged inside stacks.
    const unchanged = moveEntryOrder(state, s.stack.id, null, s.stack.id);
    expect(unchanged).toBe(state);

    const sample = [
      { id: "1", name: "Bandits", type: "JournalEntry", addedAt: 10 },
      { id: "2", name: "Acolyte", type: "Actor", addedAt: 30 },
      { id: "3", name: "Alchemist", type: "Actor", addedAt: 20 },
    ];
    expect(sortWithMode(sample, "name", (x) => x).map((x) => x.id)).toEqual(["2", "3", "1"]);
    expect(sortWithMode(sample, "type", (x) => x).map((x) => x.id)).toEqual(["2", "3", "1"]);
    expect(sortWithMode(sample, "recent", (x) => x).map((x) => x.id)).toEqual(["2", "3", "1"]);
    expect(sortWithMode(sample, "manual", (x) => x).map((x) => x.id)).toEqual(["1", "2", "3"]);
  });

  it("toggles folder collapse, structure inheritance, and per-item quest view", () => {
    const newId = seqId();
    let state = emptyDockState();
    const doc = pinDocument(state, { uuid: "JournalEntry.1", docType: "JournalEntry" }, newId, 1);
    const fld = pinFolder(doc.state, { uuid: "Folder.1", name: "Arc 1" }, newId, 2);
    state = fld.state;

    state = toggleCollapsed(state, fld.folder.id);
    expect(state.entries[1]).toMatchObject({ collapsed: true });
    state = toggleCollapsed(state, fld.folder.id, "Folder.sub");
    expect(state.entries[1]).toMatchObject({ collapsedFolders: ["Folder.sub"] });
    state = toggleFolderInheritance(state, fld.folder.id);
    expect(state.entries[1]).toMatchObject({ inheritStructure: false });

    state = toggleItemQuestView(state, doc.item.id, true);
    expect(state.entries[0]).toMatchObject({ questView: false });

    const folderChildId = `${fld.folder.id}:JournalEntry.q`;
    state = toggleItemQuestView(state, folderChildId, true);
    expect(state.entries[1]).toMatchObject({ questOverrides: { "JournalEntry.q": false } });
  });
});
