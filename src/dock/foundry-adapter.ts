import type { DockFoundryPort, DockResolvedDocument, DockResolvedFolder } from "./dock-service";
import type { QuestPageSource } from "./quest-extractor";
import type { ChecklistPageTarget } from "../view/checklist";

const TYPE_ICONS: Record<string, string> = {
  JournalEntry: "fa-solid fa-book-open",
  JournalEntryPage: "fa-solid fa-file-lines",
  Actor: "fa-solid fa-user",
  Item: "fa-solid fa-suitcase",
  Scene: "fa-solid fa-map",
  RollTable: "fa-solid fa-th-list",
  Macro: "fa-solid fa-code",
  Cards: "fa-solid fa-cards",
  Playlist: "fa-solid fa-music",
  Folder: "fa-solid fa-folder",
};

export interface FoundryDockAdapterDeps {
  localize(key: string): string;
  newId(): string;
  togglePageChecklist(
    page: ChecklistPageTarget,
    instanceId: string,
    itemIndex: number,
    checked: boolean,
  ): Promise<boolean>;
  canEditPage(page: ChecklistPageTarget | undefined): boolean;
}

/** Build the runtime Foundry bridge consumed by `createDockService`. */
export function createFoundryDockPort(deps: FoundryDockAdapterDeps): DockFoundryPort {
  return {
    resolveDocumentSync(uuid) {
      const raw = foundry.utils.fromUuidSync?.(uuid);
      if (!raw || isFolderLike(raw)) return null;
      // Compendium index stubs lack pages/permissions: let async `resolveDocument` hydrate Journals.
      if (!raw.documentName && uuid.startsWith("Compendium.")) return null;
      return toResolvedDocument(raw, deps.canEditPage);
    },

    async resolveDocument(uuid) {
      const raw = await safeFromUuid(uuid);
      if (!raw || isFolderLike(raw)) return null;
      return toResolvedDocument(raw, deps.canEditPage);
    },

    async resolveFolder(uuid) {
      const raw = await safeFromUuid(uuid);
      if (!raw || !isFolderLike(raw)) return null;
      return toResolvedFolder(raw, deps.canEditPage, new Set());
    },

    async openDocument(uuid, pageId) {
      const doc = await safeFromUuid(uuid);
      if (!doc || isFolderLike(doc)) return;
      if (doc.documentName === "JournalEntryPage" && doc.parent?.sheet?.render) {
        await doc.parent.sheet.render({ force: true, pageId: doc.id });
        doc.parent.sheet.bringToFront?.();
        return;
      }
      const sheet = doc.sheet;
      if (!sheet?.render) return;
      await sheet.render({ force: true, ...(pageId ? { pageId } : {}) });
      sheet.bringToFront?.();
    },

    async enrichHtml(html, pageUuid) {
      const relativeTo = foundry.utils.fromUuidSync?.(pageUuid) ?? undefined;
      return foundry.applications.ux.TextEditor.implementation.enrichHTML(html, {
        ...(relativeTo ? { relativeTo } : {}),
        secrets: game.user.isGM,
      });
    },

    async toggleChecklistItem(pageUuid, instanceId, itemIndex, checked) {
      const doc = await safeFromUuid(pageUuid);
      if (!doc || isFolderLike(doc)) return false;
      return deps.togglePageChecklist(doc as ChecklistPageTarget, instanceId, itemIndex, checked);
    },

    typeIcon(docType) {
      const configured = CONFIG[docType] as { sidebarIcon?: unknown } | undefined;
      if (typeof configured?.sidebarIcon === "string" && configured.sidebarIcon) {
        return configured.sidebarIcon;
      }
      return TYPE_ICONS[docType] ?? "fa-solid fa-file";
    },

    includeSecrets: () => game.user.isGM,
    localize: deps.localize,
    now: () => Date.now(),
    newId: deps.newId,
  };
}

function isFolderLike(value: FoundryDocumentLike | FoundryFolderLike): value is FoundryFolderLike {
  if (
    "contents" in value &&
    Array.isArray(value.contents) &&
    !("documentName" in value && value.documentName !== "Folder")
  ) {
    return true;
  }
  return (value as { documentName?: string }).documentName === "Folder";
}

async function safeFromUuid(uuid: string): Promise<(FoundryDocumentLike | FoundryFolderLike) | null> {
  if (!uuid) return null;
  try {
    return (await foundry.utils.fromUuid(uuid)) as (FoundryDocumentLike | FoundryFolderLike) | null;
  } catch {
    return null;
  }
}

function canViewDocument(doc: FoundryDocumentLike): boolean {
  if (typeof doc.testUserPermission !== "function") return true;
  return doc.testUserPermission(game.user, "OBSERVER") === true;
}

function toResolvedDocument(
  doc: FoundryDocumentLike,
  canEditPage: (page: ChecklistPageTarget | undefined) => boolean,
): DockResolvedDocument {
  const canView = canViewDocument(doc);
  const docType = doc.documentName || doc.type || "Document";
  const resolved: DockResolvedDocument = {
    uuid: doc.uuid,
    name: doc.name || doc.uuid,
    docType,
    ...(typeof doc.img === "string" && doc.img ? { img: doc.img } : {}),
    canView,
  };

  if (canView && docType === "JournalEntry" && doc.pages) {
    const pages = collectPages(doc.pages, canEditPage);
    if (pages.length) resolved.pages = pages;
  }
  return resolved;
}

function collectPages(
  collection: NonNullable<FoundryDocumentLike["pages"]>,
  canEditPage: (page: ChecklistPageTarget | undefined) => boolean,
): QuestPageSource[] {
  const raw = collection.contents ?? (collection.values ? [...collection.values()] : []);
  const sorted = [...raw].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
  const sources: QuestPageSource[] = [];
  for (const page of sorted) {
    if (page.type !== "text" || typeof page.text?.content !== "string") continue;
    if (
      typeof page.testUserPermission === "function" &&
      page.testUserPermission(game.user, "OBSERVER") !== true
    ) {
      continue;
    }
    sources.push({
      pageId: page.id,
      pageName: page.name,
      html: page.text.content,
      canEdit: canEditPage(page),
    });
  }
  return sources;
}

function toResolvedFolder(
  folder: FoundryFolderLike,
  canEditPage: (page: ChecklistPageTarget | undefined) => boolean,
  seen: Set<string>,
): DockResolvedFolder {
  seen.add(folder.uuid);

  const subFolders = folder.getSubfolders
    ? [...folder.getSubfolders(false)]
    : (folder.children ?? []).map((c) => c.folder);

  subFolders.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.name.localeCompare(b.name));
  const children = subFolders
    .filter((sub) => sub?.uuid && !seen.has(sub.uuid))
    .map((sub) => toResolvedFolder(sub, canEditPage, seen));

  const rawDocs = [...(folder.contents ?? [])];
  rawDocs.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || (a.name ?? "").localeCompare(b.name ?? ""));
  const documents = rawDocs
    .filter((doc): doc is FoundryDocumentLike => Boolean(doc?.uuid))
    .map((doc) => toResolvedDocument(doc, canEditPage));

  return {
    uuid: folder.uuid,
    name: folder.name,
    ...(folder.color?.css ? { color: folder.color.css } : {}),
    children,
    documents,
  };
}
