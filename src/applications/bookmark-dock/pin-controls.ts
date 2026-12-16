import type { DockService } from "../../dock/dock-service";

const PIN_UUID_ATTR = "data-loreframe-pin-uuid";
const PIN_TYPE_ATTR = "data-loreframe-pin-type";
const HEADER_PIN_CLASS = "loreframe-pin-control";
const DIR_PIN_CLASS = "loreframe-dir-pin";

const DIRECTORY_CONTEXT_DOCUMENTS = [
  "JournalEntry",
  "Actor",
  "Item",
  "Scene",
  "RollTable",
  "Macro",
  "Cards",
  "Playlist",
] as const;

interface DocumentSheetLike {
  document?: {
    uuid?: unknown;
    documentName?: unknown;
  };
}

interface HeaderControlLike {
  action: string;
  icon: string;
  label: string;
  onClick: () => unknown;
}

interface DirectoryCollectionLike {
  documentName?: string;
  collection?: string;
  get?(id: string): { uuid?: string } | undefined;
  index?: { get?(id: string): { uuid?: string } | undefined };
}

interface DocumentDirectoryLike {
  collection?: DirectoryCollectionLike;
}

interface ContextOptionLike {
  name: string;
  icon: string;
  condition?: (target: HTMLElement) => boolean;
  callback: (target: HTMLElement) => unknown;
}

/**
 * Attach pin toggle controls to Foundry DocumentSheetV2 headers, directory rows/folders,
 * and context menus, keeping all pin badges synchronized with `DockService`.
 */
export function registerDockPinControls(service: DockService): void {
  Hooks.on("renderDocumentSheetV2", (app: DocumentSheetLike, element: HTMLElement) => {
    const uuid = typeof app?.document?.uuid === "string" ? app.document.uuid : "";
    const docType = typeof app?.document?.documentName === "string" ? app.document.documentName : undefined;
    if (!uuid || !(element instanceof HTMLElement)) return;
    attachSheetHeaderPin(element, uuid, docType, service);
  });

  Hooks.on("getHeaderControlsApplicationV2", (app: DocumentSheetLike, controls: HeaderControlLike[]) => {
    const uuid = typeof app?.document?.uuid === "string" ? app.document.uuid : "";
    const docType = typeof app?.document?.documentName === "string" ? app.document.documentName : undefined;
    if (!uuid || !Array.isArray(controls)) return;
    const pinned = service.isPinned(uuid);
    controls.push({
      action: "loreframePin",
      icon: "fa-solid fa-thumbtack",
      label: pinned ? "LOREFRAME.Dock.UnpinObject" : "LOREFRAME.Dock.PinObject",
      onClick: () => void service.togglePinByUuid(uuid, docType),
    });
  });

  Hooks.on("renderDocumentDirectory", (app: DocumentDirectoryLike, element: HTMLElement) => {
    if (!(element instanceof HTMLElement)) return;
    attachDirectoryPins(app, element, service);
  });

  Hooks.on("getFolderContextOptions", (_dir: unknown, options: ContextOptionLike[]) => {
    if (!Array.isArray(options)) return;
    options.push(
      createContextPinOption(service, (target) => ({
        uuid: target.closest<HTMLElement>("[data-uuid]")?.dataset.uuid ?? "",
        docType: "Folder",
      })),
    );
  });

  for (const docType of DIRECTORY_CONTEXT_DOCUMENTS) {
    Hooks.on(`get${docType}ContextOptions`, (dir: DocumentDirectoryLike, options: ContextOptionLike[]) => {
      if (!Array.isArray(options)) return;
      options.push(
        createContextPinOption(service, (target) => {
          const li = target.closest<HTMLElement>("[data-entry-id]");
          const uuid = resolveDirectoryEntryUuid(dir?.collection, li?.dataset.entryId);
          return { uuid, docType };
        }),
      );
    });
  }

  service.onChange(() => syncAllPinButtons(service));
}

function attachSheetHeaderPin(
  sheetEl: HTMLElement,
  uuid: string,
  docType: string | undefined,
  service: DockService,
): void {
  const header = sheetEl.querySelector<HTMLElement>(".window-header");
  if (!header) return;

  let button = header.querySelector<HTMLButtonElement>(`.${HEADER_PIN_CLASS}`);
  if (!button) {
    button = document.createElement("button");
    button.type = "button";
    button.className = `header-control icon fa-solid fa-thumbtack ${HEADER_PIN_CLASS}`;
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const targetUuid = button?.getAttribute(PIN_UUID_ATTR) ?? "";
      const targetType = button?.getAttribute(PIN_TYPE_ATTR) || undefined;
      if (targetUuid) void service.togglePinByUuid(targetUuid, targetType);
    });
    const anchor =
      header.querySelector('[data-action="toggleControls"]') ?? header.querySelector('[data-action="close"]');
    if (anchor) header.insertBefore(button, anchor);
    else header.appendChild(button);
  }

  button.setAttribute(PIN_UUID_ATTR, uuid);
  if (docType) button.setAttribute(PIN_TYPE_ATTR, docType);
  applyPinVisualState(button, service.isPinned(uuid));
}

function attachDirectoryPins(
  app: DocumentDirectoryLike,
  directoryEl: HTMLElement,
  service: DockService,
): void {
  const docType = app?.collection?.documentName;

  for (const folderEl of directoryEl.querySelectorAll<HTMLElement>(".directory-item.folder[data-uuid]")) {
    const uuid = folderEl.dataset.uuid;
    const header = folderEl.querySelector<HTMLElement>(":scope > .folder-header");
    if (!uuid || !header) continue;
    ensureDirectoryPinButton(header, uuid, "Folder", service, header.querySelector(".create-button"));
  }

  if (!docType) return;
  for (const entryEl of directoryEl.querySelectorAll<HTMLElement>(".directory-item.entry[data-entry-id]")) {
    const uuid = resolveDirectoryEntryUuid(app.collection, entryEl.dataset.entryId);
    if (!uuid) continue;
    ensureDirectoryPinButton(entryEl, uuid, docType, service, null);
  }
}

function ensureDirectoryPinButton(
  container: HTMLElement,
  uuid: string,
  docType: string,
  service: DockService,
  insertBefore: Element | null,
): void {
  container.classList.add("loreframe-pin-host");
  let button = container.querySelector<HTMLButtonElement>(`:scope > .${DIR_PIN_CLASS}`);
  if (!button) {
    button = document.createElement("button");
    button.type = "button";
    button.className = DIR_PIN_CLASS;
    const icon = document.createElement("i");
    icon.className = "fa-solid fa-thumbtack fa-fw";
    icon.setAttribute("aria-hidden", "true");
    button.append(icon);
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const targetUuid = button?.getAttribute(PIN_UUID_ATTR) ?? "";
      const targetType = button?.getAttribute(PIN_TYPE_ATTR) || undefined;
      if (targetUuid) void service.togglePinByUuid(targetUuid, targetType);
    });
    if (insertBefore && insertBefore.parentElement === container) {
      container.insertBefore(button, insertBefore);
    } else {
      container.appendChild(button);
    }
  }

  button.setAttribute(PIN_UUID_ATTR, uuid);
  button.setAttribute(PIN_TYPE_ATTR, docType);
  applyPinVisualState(button, service.isPinned(uuid));
}

function createContextPinOption(
  service: DockService,
  resolve: (target: HTMLElement) => { uuid: string; docType?: string },
): ContextOptionLike {
  return {
    name: "LOREFRAME.Dock.PinObject",
    icon: '<i class="fa-solid fa-thumbtack"></i>',
    condition: (target) => {
      const { uuid } = resolve(target);
      return Boolean(uuid) && !service.isPinned(uuid);
    },
    callback: (target) => {
      const { uuid, docType } = resolve(target);
      if (uuid) void service.pinByUuid(uuid, docType);
    },
  };
}

function resolveDirectoryEntryUuid(
  collection: DirectoryCollectionLike | undefined,
  entryId: string | undefined,
): string {
  if (!collection || !entryId) return "";
  const docUuid = collection.get?.(entryId)?.uuid;
  if (docUuid) return docUuid;
  const indexUuid = collection.index?.get?.(entryId)?.uuid;
  if (indexUuid) return indexUuid;
  if (collection.collection && collection.documentName) {
    return `Compendium.${collection.collection}.${collection.documentName}.${entryId}`;
  }
  return collection.documentName ? `${collection.documentName}.${entryId}` : "";
}

function syncAllPinButtons(service: DockService): void {
  for (const button of document.querySelectorAll<HTMLElement>(`[${PIN_UUID_ATTR}]`)) {
    const uuid = button.getAttribute(PIN_UUID_ATTR);
    if (uuid) applyPinVisualState(button, service.isPinned(uuid));
  }
}

function applyPinVisualState(button: HTMLElement, pinned: boolean): void {
  const label = game.i18n.localize(pinned ? "LOREFRAME.Dock.UnpinObject" : "LOREFRAME.Dock.PinObject");
  button.setAttribute("aria-pressed", String(pinned));
  button.setAttribute("aria-label", label);
  button.setAttribute("data-tooltip", label);
}
