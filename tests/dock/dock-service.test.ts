import { describe, expect, it, vi } from "vitest";
import { emptyDockState, type DockState } from "../../src/dock/dock-model";
import {
  createDockService,
  type DockFoundryPort,
  type DockResolvedDocument,
  type DockResolvedFolder,
} from "../../src/dock/dock-service";

const QUEST_HTML = `
<section data-loreframe-template="checklist" data-loreframe-instance="q1">
  <h3 data-loreframe-field="title">Bounty</h3>
  <ul data-loreframe-field="items">
    <li data-loreframe-checked="true"><p>Accept contract</p></li>
    <li><p>Slay @UUID[Actor.wolf]{Dire Wolf}</p></li>
  </ul>
</section>
`;

function createHarness(initialState: DockState = emptyDockState()) {
  let saved: DockState = initialState;
  const docs = new Map<string, DockResolvedDocument>();
  const folders = new Map<string, DockResolvedFolder>();
  let nextSeq = 0;

  const toggleChecklistItem = vi.fn(async () => true);
  const openDocument = vi.fn(async () => {});

  const foundry: DockFoundryPort = {
    resolveDocumentSync: (uuid) => docs.get(uuid) ?? null,
    resolveDocument: async (uuid) => docs.get(uuid) ?? null,
    resolveFolder: async (uuid) => folders.get(uuid) ?? null,
    openDocument,
    enrichHtml: async (html) => html.replace("@UUID[Actor.wolf]{Dire Wolf}", "<a>Dire Wolf</a>"),
    toggleChecklistItem,
    typeIcon: (type) => `fa-solid fa-${type.toLowerCase()}`,
    includeSecrets: () => false,
    localize: (key) => key,
    now: () => 1000 + nextSeq,
    newId: () => String(++nextSeq),
  };

  const service = createDockService({
    storage: {
      read: () => saved,
      write: async (next) => {
        saved = next;
      },
    },
    foundry,
  });

  return {
    service,
    docs,
    folders,
    toggleChecklistItem,
    openDocument,
    getSaved: () => saved,
  };
}

describe("dock-service", () => {
  it("auto-enables RPG quest view when pinning journals with Loreframe checklists", async () => {
    const h = createHarness();
    h.docs.set("JournalEntry.q", {
      uuid: "JournalEntry.q",
      name: "Bounties",
      docType: "JournalEntry",
      canView: true,
      pages: [{ pageId: "page1", pageName: "Main", html: QUEST_HTML, canEdit: true }],
    });
    h.docs.set("Actor.hero", {
      uuid: "Actor.hero",
      name: "Valen",
      docType: "Actor",
      canView: true,
    });

    await h.service.pinByUuid("JournalEntry.q", "JournalEntry");
    await h.service.pinByUuid("Actor.hero", "Actor");

    const model = await h.service.buildViewModel();
    expect(model.totalPins).toBe(2);
    expect(model.hasAnyQuests).toBe(true);

    const journalItem = model.entries[0]!;
    expect(journalItem.kind).toBe("item");
    if (journalItem.kind === "item") {
      expect(journalItem.hasQuests).toBe(true);
      expect(journalItem.questView).toBe(true);
      expect(journalItem.questDone).toBe(1);
      expect(journalItem.questTotal).toBe(2);
      expect(journalItem.quests[0]?.progressPercent).toBe(50);
      expect(journalItem.quests[0]?.items[1]?.enrichedHtml).toBe("Slay <a>Dire Wolf</a>");
    }

    const actorItem = model.entries[1]!;
    if (actorItem.kind === "item") {
      expect(actorItem.hasQuests).toBe(false);
      expect(actorItem.questView).toBe(false);
    }
  });

  it("hides completed objectives when requested and forwards read-only status", async () => {
    const h = createHarness();
    h.docs.set("JournalEntry.readonly", {
      uuid: "JournalEntry.readonly",
      name: "Notice Board",
      docType: "JournalEntry",
      canView: true,
      pages: [{ pageId: "p1", pageName: "Jobs", html: QUEST_HTML, canEdit: false }],
    });

    await h.service.pinByUuid("JournalEntry.readonly", "JournalEntry");
    await h.service.setHideCompletedQuests(true);

    const model = await h.service.buildViewModel();
    const entry = model.entries[0]!;
    if (entry.kind === "item") {
      const quest = entry.quests[0]!;
      expect(quest.canEdit).toBe(false);
      expect(quest.done).toBe(1);
      expect(quest.total).toBe(2);
      expect(quest.items).toHaveLength(1);
      expect(quest.items[0]?.index).toBe(1);
    }

    await h.service.toggleQuestObjective("JournalEntry.readonly", "p1", "q1", 1, true);
    expect(h.toggleChecklistItem).toHaveBeenCalledWith(
      "JournalEntry.readonly.JournalEntryPage.p1",
      "q1",
      1,
      true,
    );
  });

  it("renders nested folders when inheritStructure is enabled and flattens when disabled", async () => {
    const h = createHarness();
    const docRoot: DockResolvedDocument = {
      uuid: "JournalEntry.root",
      name: "Root Note",
      docType: "JournalEntry",
      canView: true,
    };
    const docSecret: DockResolvedDocument = {
      uuid: "JournalEntry.hidden",
      name: "Secret",
      docType: "JournalEntry",
      canView: false,
    };
    const docChild: DockResolvedDocument = {
      uuid: "Actor.child",
      name: "Goblin",
      docType: "Actor",
      canView: true,
    };
    h.folders.set("Folder.world", {
      uuid: "Folder.world",
      name: "Campaign",
      color: "#c05030",
      documents: [docRoot, docSecret],
      children: [
        {
          uuid: "Folder.sub",
          name: "Monsters",
          documents: [docChild],
          children: [],
        },
      ],
    });

    await h.service.pinByUuid("Folder.world", "Folder");
    const treeModel = await h.service.buildViewModel();
    const folderEntry = treeModel.entries[0]!;
    expect(folderEntry.kind).toBe("folder");
    if (folderEntry.kind === "folder") {
      expect(folderEntry.inheritStructure).toBe(true);
      expect(folderEntry.count).toBe(2);
      expect(folderEntry.items.map((i) => i.uuid)).toEqual(["JournalEntry.root"]);
      expect(folderEntry.subfolders[0]?.items.map((i) => i.uuid)).toEqual(["Actor.child"]);
    }

    await h.service.toggleInheritStructure(folderEntry.id);
    const flatModel = await h.service.buildViewModel();
    const flatFolder = flatModel.entries[0]!;
    if (flatFolder.kind === "folder") {
      expect(flatFolder.inheritStructure).toBe(false);
      expect(flatFolder.subfolders).toHaveLength(0);
      expect(flatFolder.items.map((i) => i.uuid)).toEqual(["JournalEntry.root", "Actor.child"]);
    }
  });

  it("handles unavailable or unauthorized documents without throwing", async () => {
    const h = createHarness();
    h.docs.set("JournalEntry.deleted", {
      uuid: "JournalEntry.deleted",
      name: "Old Journal",
      docType: "JournalEntry",
      canView: true,
    });
    h.docs.set("Actor.hidden", {
      uuid: "Actor.hidden",
      name: "Boss",
      docType: "Actor",
      canView: true,
    });

    await h.service.pinByUuid("JournalEntry.deleted", "JournalEntry");
    await h.service.pinByUuid("Actor.hidden", "Actor");

    // Simulate document deletion and permission revocation.
    h.docs.delete("JournalEntry.deleted");
    h.docs.set("Actor.hidden", {
      uuid: "Actor.hidden",
      name: "Boss",
      docType: "Actor",
      canView: false,
    });
    h.service.notifyExternalChange();

    const onChange = vi.fn();
    const unsubscribe = h.service.onChange(onChange);
    const model = await h.service.buildViewModel();

    expect(model.entries[0]).toMatchObject({ status: "unavailable", name: "Old Journal" });
    expect(model.entries[1]).toMatchObject({ status: "unavailable", name: "Boss" });

    await h.service.openPinned("JournalEntry.deleted");
    expect(h.openDocument).toHaveBeenCalledWith("JournalEntry.deleted", undefined);
    unsubscribe();
  });
});
