import { logger } from "../utils/logger";
import {
  createStack,
  dissolveStack,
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
  type DockEntry,
  type DockFolderEntry,
  type DockItemEntry,
  type DockSortMode,
  type DockState,
} from "./dock-model";
import {
  extractQuestsFromPages,
  hasLoreframeChecklist,
  type QuestChecklist,
  type QuestPageSource,
} from "./quest-extractor";

export interface DockResolvedDocument {
  uuid: string;
  name: string;
  docType: string;
  img?: string;
  canView: boolean;
  pages?: QuestPageSource[];
}

export interface DockResolvedFolder {
  uuid: string;
  name: string;
  color?: string;
  children: DockResolvedFolder[];
  documents: DockResolvedDocument[];
}

export interface DockResolvedQuestObjective {
  index: number;
  depth: number;
  checked: boolean;
  enrichedHtml: string;
  text: string;
}

export interface DockResolvedQuest {
  pageId: string;
  pageName: string;
  instanceId: string;
  title: string;
  canEdit: boolean;
  done: number;
  total: number;
  progressPercent: number;
  items: DockResolvedQuestObjective[];
}

export interface DockItemView {
  kind: "item";
  id: string;
  uuid: string;
  docType: string;
  name: string;
  img: string | null;
  icon: string;
  status: "ready" | "loading" | "unavailable";
  inStack: boolean;
  hasQuests: boolean;
  questView: boolean;
  questDone: number;
  questTotal: number;
  quests: DockResolvedQuest[];
}

export interface DockStackView {
  kind: "stack";
  id: string;
  name: string;
  collapsed: boolean;
  count: number;
  items: DockItemView[];
}

export interface DockFolderBranchView {
  uuid: string;
  name: string;
  color: string | null;
  collapsed: boolean;
  depth: number;
  subfolders: DockFolderBranchView[];
  items: DockItemView[];
}

export interface DockFolderView {
  kind: "folder";
  id: string;
  uuid: string;
  name: string;
  color: string | null;
  collapsed: boolean;
  inheritStructure: boolean;
  status: "ready" | "loading" | "unavailable";
  count: number;
  subfolders: DockFolderBranchView[];
  items: DockItemView[];
}

export type DockEntryView = DockItemView | DockStackView | DockFolderView;

export interface DockViewModel {
  pinnedOpen: boolean;
  sortMode: DockSortMode;
  hideCompletedQuests: boolean;
  empty: boolean;
  totalPins: number;
  hasAnyQuests: boolean;
  entries: DockEntryView[];
}

export interface DockStoragePort {
  read(): unknown;
  write(state: DockState): Promise<unknown>;
}

export interface DockFoundryPort {
  resolveDocumentSync(uuid: string): DockResolvedDocument | null;
  resolveDocument(uuid: string): Promise<DockResolvedDocument | null>;
  resolveFolder(uuid: string): Promise<DockResolvedFolder | null>;
  openDocument(uuid: string, pageId?: string): Promise<void>;
  enrichHtml(html: string, pageUuid: string): Promise<string>;
  toggleChecklistItem(
    pageUuid: string,
    instanceId: string,
    itemIndex: number,
    checked: boolean,
  ): Promise<boolean>;
  typeIcon(docType: string): string;
  includeSecrets(): boolean;
  localize(key: string): string;
  now(): number;
  newId(): string;
}

export interface DockService {
  getState(): DockState;
  isPinned(uuid: string): boolean;
  onChange(listener: () => void): () => void;
  notifyExternalChange(): void;
  buildViewModel(): Promise<DockViewModel>;
  pinByUuid(uuid: string, docType?: string, targetStackId?: string): Promise<boolean>;
  togglePinByUuid(uuid: string, docType?: string): Promise<boolean>;
  unpinUuid(uuid: string): Promise<void>;
  removeEntry(entryId: string): Promise<void>;
  createNewStack(name?: string): Promise<void>;
  stackOnto(sourceItemId: string, targetId: string): Promise<void>;
  unstack(itemId: string): Promise<void>;
  dissolve(stackId: string): Promise<void>;
  renameStackById(stackId: string, name: string): Promise<void>;
  toggleCollapse(entryId: string, subfolderUuid?: string): Promise<void>;
  toggleInheritStructure(folderEntryId: string): Promise<void>;
  toggleQuestMode(itemId: string, current: boolean): Promise<void>;
  stepOrder(entryId: string, delta: -1 | 1): Promise<void>;
  moveOrder(entryId: string, targetId: string | null, targetStackId?: string | null): Promise<void>;
  setSortMode(mode: DockSortMode): Promise<void>;
  setPinnedOpen(open: boolean): Promise<void>;
  setHideCompletedQuests(hide: boolean): Promise<void>;
  openPinned(uuid: string, pageId?: string): Promise<void>;
  toggleQuestObjective(
    journalUuid: string,
    pageId: string,
    instanceId: string,
    itemIndex: number,
    checked: boolean,
  ): Promise<boolean>;
}

export function createDockService(deps: { storage: DockStoragePort; foundry: DockFoundryPort }): DockService {
  const { storage, foundry } = deps;
  const listeners = new Set<() => void>();
  const docCache = new Map<string, DockResolvedDocument | null>();
  const folderCache = new Map<string, DockResolvedFolder | null>();
  let state: DockState = sanitizeDockState(storage.read());
  let writeChain: Promise<void> = Promise.resolve();

  function notify(): void {
    for (const listener of [...listeners]) listener();
  }

  function persist(next: DockState): Promise<void> {
    state = next;
    notify();
    writeChain = writeChain
      .catch(() => undefined)
      .then(async () => {
        try {
          await storage.write(state);
        } catch (error) {
          logger.error("Could not persist Loreframe bookmarks", error);
        }
      });
    return writeChain;
  }

  async function resolveDoc(uuid: string): Promise<DockResolvedDocument | null> {
    const sync = foundry.resolveDocumentSync(uuid);
    if (sync) {
      docCache.set(uuid, sync);
      return sync;
    }
    if (docCache.has(uuid)) return docCache.get(uuid) ?? null;
    try {
      const resolved = await foundry.resolveDocument(uuid);
      docCache.set(uuid, resolved);
      return resolved;
    } catch (error) {
      logger.warn(`Could not resolve pinned document "${uuid}"`, error);
      docCache.set(uuid, null);
      return null;
    }
  }

  async function resolveFolder(uuid: string): Promise<DockResolvedFolder | null> {
    try {
      const resolved = await foundry.resolveFolder(uuid);
      folderCache.set(uuid, resolved);
      return resolved;
    } catch (error) {
      logger.warn(`Could not resolve pinned folder "${uuid}"`, error);
      return folderCache.get(uuid) ?? null;
    }
  }

  async function toItemView(
    item: DockItemEntry,
    doc: DockResolvedDocument | null,
    inStack: boolean,
  ): Promise<DockItemView> {
    if (!doc) {
      return {
        kind: "item",
        id: item.id,
        uuid: item.uuid,
        docType: item.docType,
        name: item.label || foundry.localize("LOREFRAME.Dock.Unavailable"),
        img: null,
        icon: "fa-solid fa-triangle-exclamation",
        status: "unavailable",
        inStack,
        hasQuests: false,
        questView: false,
        questDone: 0,
        questTotal: 0,
        quests: [],
      };
    }

    if (!doc.canView) {
      return {
        kind: "item",
        id: item.id,
        uuid: item.uuid,
        docType: doc.docType,
        name: item.label || foundry.localize("LOREFRAME.Dock.NoPermission"),
        img: null,
        icon: "fa-solid fa-lock",
        status: "unavailable",
        inStack,
        hasQuests: false,
        questView: false,
        questDone: 0,
        questTotal: 0,
        quests: [],
      };
    }

    const rawQuests = doc.pages
      ? extractQuestsFromPages(doc.pages, { includeSecrets: foundry.includeSecrets() })
      : [];
    const hasQuests = rawQuests.length > 0;
    const questView = hasQuests && (item.questView ?? true);
    const quests = questView
      ? await enrichQuests(rawQuests, doc.uuid, foundry, state.hideCompletedQuests)
      : [];
    const questDone = rawQuests.reduce((sum, q) => sum + q.done, 0);
    const questTotal = rawQuests.reduce((sum, q) => sum + q.total, 0);

    return {
      kind: "item",
      id: item.id,
      uuid: item.uuid,
      docType: doc.docType,
      name: doc.name,
      img: doc.img || null,
      icon: foundry.typeIcon(doc.docType),
      status: "ready",
      inStack,
      hasQuests,
      questView,
      questDone,
      questTotal,
      quests,
    };
  }

  async function buildFolderBranch(
    folder: DockResolvedFolder,
    entry: DockFolderEntry,
    depth: number,
  ): Promise<DockFolderBranchView> {
    const sortedDocs = sortWithMode(
      folder.documents.filter((d) => d.canView),
      state.sortMode,
      (d) => ({ name: d.name, type: d.docType, addedAt: entry.addedAt }),
    );
    const items = await Promise.all(
      sortedDocs.map((doc) =>
        toItemView(
          {
            kind: "item",
            id: `${entry.id}:${doc.uuid}`,
            uuid: doc.uuid,
            docType: doc.docType,
            label: doc.name,
            addedAt: entry.addedAt,
            ...(typeof entry.questOverrides?.[doc.uuid] === "boolean"
              ? { questView: entry.questOverrides[doc.uuid] }
              : {}),
          },
          doc,
          false,
        ),
      ),
    );
    const sortedSubs = sortWithMode(folder.children, state.sortMode, (sub) => ({
      name: sub.name,
      type: "Folder",
      addedAt: entry.addedAt,
    }));
    const subfolders = await Promise.all(sortedSubs.map((sub) => buildFolderBranch(sub, entry, depth + 1)));
    return {
      uuid: folder.uuid,
      name: folder.name,
      color: folder.color || null,
      collapsed: entry.collapsedFolders.includes(folder.uuid),
      depth,
      subfolders,
      items,
    };
  }

  function flattenFolderDocuments(folder: DockResolvedFolder): DockResolvedDocument[] {
    return [...folder.documents, ...folder.children.flatMap(flattenFolderDocuments)];
  }

  function countBranch(branch: Pick<DockFolderBranchView, "items" | "subfolders">): number {
    return branch.items.length + branch.subfolders.reduce((sum, sub) => sum + countBranch(sub), 0);
  }

  return {
    getState: () => state,

    isPinned: (uuid) => isPinnedUuid(state, uuid),

    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    notifyExternalChange() {
      docCache.clear();
      folderCache.clear();
      notify();
    },

    async buildViewModel() {
      const sortedEntries = sortWithMode(state.entries, state.sortMode, (entry) => ({
        name: entryLabel(entry, docCache, folderCache),
        type: entry.kind === "item" ? entry.docType : entry.kind,
        addedAt: entry.addedAt,
      }));

      const entries: DockEntryView[] = await Promise.all(
        sortedEntries.map(async (entry): Promise<DockEntryView> => {
          if (entry.kind === "item") {
            return toItemView(entry, await resolveDoc(entry.uuid), false);
          }
          if (entry.kind === "stack") {
            const resolved = await Promise.all(
              entry.items.map(async (item) => ({ item, doc: await resolveDoc(item.uuid) })),
            );
            const sortedItems = sortWithMode(resolved, state.sortMode, ({ item, doc }) => ({
              name: doc?.name || item.label || item.uuid,
              type: doc?.docType || item.docType,
              addedAt: item.addedAt,
            }));
            const items = await Promise.all(sortedItems.map(({ item, doc }) => toItemView(item, doc, true)));
            return {
              kind: "stack",
              id: entry.id,
              name: entry.name,
              collapsed: entry.collapsed,
              count: items.length,
              items,
            };
          }
          const folder = await resolveFolder(entry.uuid);
          if (!folder) {
            return {
              kind: "folder",
              id: entry.id,
              uuid: entry.uuid,
              name: entry.name || foundry.localize("LOREFRAME.Dock.Unavailable"),
              color: null,
              collapsed: entry.collapsed,
              inheritStructure: entry.inheritStructure,
              status: "unavailable",
              count: 0,
              subfolders: [],
              items: [],
            };
          }
          if (!entry.inheritStructure) {
            const flatDocs = sortWithMode(
              flattenFolderDocuments(folder).filter((d) => d.canView),
              state.sortMode,
              (d) => ({ name: d.name, type: d.docType, addedAt: entry.addedAt }),
            );
            const items = await Promise.all(
              flatDocs.map((doc) =>
                toItemView(
                  {
                    kind: "item",
                    id: `${entry.id}:${doc.uuid}`,
                    uuid: doc.uuid,
                    docType: doc.docType,
                    label: doc.name,
                    addedAt: entry.addedAt,
                    ...(typeof entry.questOverrides?.[doc.uuid] === "boolean"
                      ? { questView: entry.questOverrides[doc.uuid] }
                      : {}),
                  },
                  doc,
                  false,
                ),
              ),
            );
            return {
              kind: "folder",
              id: entry.id,
              uuid: entry.uuid,
              name: folder.name,
              color: folder.color || null,
              collapsed: entry.collapsed,
              inheritStructure: false,
              status: "ready",
              count: items.length,
              subfolders: [],
              items,
            };
          }
          const branch = await buildFolderBranch(folder, entry, 0);
          return {
            kind: "folder",
            id: entry.id,
            uuid: entry.uuid,
            name: folder.name,
            color: folder.color || null,
            collapsed: entry.collapsed,
            inheritStructure: true,
            status: "ready",
            count: countBranch(branch),
            subfolders: branch.subfolders,
            items: branch.items,
          };
        }),
      );

      const hasAnyQuests = entries.some((entry) => entryHasQuests(entry));
      const totalPins = countTotalPins(state.entries);
      return {
        pinnedOpen: state.pinnedOpen,
        sortMode: state.sortMode,
        hideCompletedQuests: state.hideCompletedQuests,
        empty: entries.length === 0,
        totalPins,
        hasAnyQuests,
        entries,
      };
    },

    async pinByUuid(uuid, docType, targetStackId) {
      if (!uuid) return false;
      if (docType === "Folder" || uuid.startsWith("Folder.")) {
        const folder = await resolveFolder(uuid);
        if (!folder) return false;
        const { state: next, added } = pinFolder(
          state,
          { uuid, name: folder.name, inheritStructure: true },
          foundry.newId,
          foundry.now(),
        );
        if (added) await persist(next);
        return added;
      }

      const doc = await resolveDoc(uuid);
      if (!doc || !doc.canView) return false;
      const includeSecrets = foundry.includeSecrets();
      const hasQuests =
        doc.pages?.some((page) => hasLoreframeChecklist(page.html, { includeSecrets })) ?? false;
      const { state: next, added } = pinDocument(
        state,
        {
          uuid: doc.uuid,
          docType: doc.docType || docType || "Document",
          label: doc.name,
          ...(hasQuests ? { questView: true } : {}),
          ...(targetStackId ? { targetStackId } : {}),
        },
        foundry.newId,
        foundry.now(),
      );
      if (added) await persist(next);
      return added;
    },

    async togglePinByUuid(uuid, docType) {
      if (isPinnedUuid(state, uuid)) {
        await persist(unpinByUuid(state, uuid));
        return false;
      }
      return this.pinByUuid(uuid, docType);
    },

    async unpinUuid(uuid) {
      await persist(unpinByUuid(state, uuid));
    },

    async removeEntry(entryId) {
      await persist(removeEntryById(state, entryId));
    },

    async createNewStack(name) {
      const label = name?.trim() || foundry.localize("LOREFRAME.Dock.DefaultStackName");
      const { state: next } = createStack(state, label, foundry.newId, foundry.now());
      await persist(next);
    },

    async stackOnto(sourceItemId, targetId) {
      const defaultName = foundry.localize("LOREFRAME.Dock.DefaultStackName");
      await persist(stackItemOnto(state, sourceItemId, targetId, defaultName, foundry.newId, foundry.now()));
    },

    async unstack(itemId) {
      await persist(unstackItem(state, itemId));
    },

    async dissolve(stackId) {
      await persist(dissolveStack(state, stackId));
    },

    async renameStackById(stackId, name) {
      await persist(renameStack(state, stackId, name));
    },

    async toggleCollapse(entryId, subfolderUuid) {
      await persist(toggleCollapsed(state, entryId, subfolderUuid));
    },

    async toggleInheritStructure(folderEntryId) {
      await persist(toggleFolderInheritance(state, folderEntryId));
    },

    async toggleQuestMode(itemId, current) {
      await persist(toggleItemQuestView(state, itemId, current));
    },

    async stepOrder(entryId, delta) {
      await persist(stepEntryOrder(state, entryId, delta));
    },

    async moveOrder(entryId, targetId, targetStackId = null) {
      await persist(moveEntryOrder(state, entryId, targetId, targetStackId));
    },

    async setSortMode(mode) {
      if (state.sortMode === mode) return;
      await persist({ ...state, sortMode: mode });
    },

    async setPinnedOpen(open) {
      if (state.pinnedOpen === open) return;
      await persist({ ...state, pinnedOpen: open });
    },

    async setHideCompletedQuests(hide) {
      if (state.hideCompletedQuests === hide) return;
      await persist({ ...state, hideCompletedQuests: hide });
    },

    async openPinned(uuid, pageId) {
      await foundry.openDocument(uuid, pageId);
    },

    async toggleQuestObjective(journalUuid, pageId, instanceId, itemIndex, checked) {
      const pageUuid = journalUuid.includes("JournalEntryPage.")
        ? journalUuid
        : `${journalUuid}.JournalEntryPage.${pageId}`;
      const ok = await foundry.toggleChecklistItem(pageUuid, instanceId, itemIndex, checked);
      if (ok) docCache.delete(journalUuid);
      notify();
      return ok;
    },
  };
}

async function enrichQuests(
  quests: readonly QuestChecklist[],
  docUuid: string,
  foundry: DockFoundryPort,
  hideCompleted: boolean,
): Promise<DockResolvedQuest[]> {
  return Promise.all(
    quests.map(async (quest) => {
      const visible = hideCompleted ? quest.items.filter((i) => !i.checked) : quest.items;
      const pageUuid = docUuid.includes("JournalEntryPage.")
        ? docUuid
        : `${docUuid}.JournalEntryPage.${quest.pageId}`;
      const items = await Promise.all(
        visible.map(async (item) => ({
          index: item.index,
          depth: item.depth,
          checked: item.checked,
          enrichedHtml: await foundry.enrichHtml(item.html, pageUuid),
          text: item.text,
        })),
      );
      return {
        pageId: quest.pageId,
        pageName: quest.pageName,
        instanceId: quest.instanceId,
        title: quest.title,
        canEdit: quest.canEdit,
        done: quest.done,
        total: quest.total,
        progressPercent: quest.total ? Math.round((quest.done / quest.total) * 100) : 0,
        items,
      };
    }),
  );
}

function entryLabel(
  entry: DockEntry,
  docCache: Map<string, DockResolvedDocument | null>,
  folderCache: Map<string, DockResolvedFolder | null>,
): string {
  if (entry.kind === "stack") return entry.name;
  if (entry.kind === "folder") return folderCache.get(entry.uuid)?.name || entry.name || entry.uuid;
  return docCache.get(entry.uuid)?.name || entry.label || entry.uuid;
}

function entryHasQuests(entry: DockEntryView): boolean {
  if (entry.kind === "item") return entry.hasQuests;
  if (entry.kind === "stack") return entry.items.some((i) => i.hasQuests);
  return entry.items.some((i) => i.hasQuests) || entry.subfolders.some(branchHasQuests);
}

function branchHasQuests(branch: DockFolderBranchView): boolean {
  return branch.items.some((i) => i.hasQuests) || branch.subfolders.some(branchHasQuests);
}

function countTotalPins(entries: readonly DockEntry[]): number {
  return entries.reduce((sum, entry) => {
    if (entry.kind === "stack") return sum + entry.items.length;
    return sum + 1;
  }, 0);
}
