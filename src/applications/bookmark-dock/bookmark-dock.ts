import { MODULE_ID } from "../../constants";
import type { DockSortMode } from "../../dock/dock-model";
import type { DockService } from "../../dock/dock-service";
import { escapeHtml } from "../../utils/html";
import { logger } from "../../utils/logger";

const TEMPLATE_DIR = `modules/${MODULE_ID}/templates/applications`;
const DOCK_DRAG_MIME = "application/x-loreframe-dock";
const HOVER_CLOSE_DELAY_MS = 220;

const SORT_OPTIONS: { value: DockSortMode; label: string }[] = [
  { value: "manual", label: "LOREFRAME.Dock.Sort.Manual" },
  { value: "name", label: "LOREFRAME.Dock.Sort.Name" },
  { value: "type", label: "LOREFRAME.Dock.Sort.Type" },
  { value: "recent", label: "LOREFRAME.Dock.Sort.Recent" },
];

interface InternalDragPayload {
  entryId: string;
  kind: string;
  uuid: string;
}

type DropIntent =
  | { kind: "unstack"; element: HTMLElement }
  | { kind: "stack"; stackId: string; beforeItemId: string | null; element: HTMLElement }
  | { kind: "stackOnto"; targetItemId: string; element: HTMLElement }
  | { kind: "reorder"; targetId: string | null; after: boolean; element: HTMLElement }
  | { kind: "root"; element: HTMLElement };

export interface BookmarkDockController {
  render(): Promise<void>;
  close(): Promise<void>;
}

/**
 * Mount the frameless left-edge bookmark dock and quest tracker once Foundry is ready.
 * The ApplicationV2 subclass is built lazily because Foundry UI globals only exist at runtime.
 */
export function createBookmarkDock(service: DockService): BookmarkDockController {
  const DockClass = defineBookmarkDock(service);
  const app = new DockClass();
  return {
    async render() {
      await app.render({ force: true });
    },
    async close() {
      await app.close();
    },
  };
}

function defineBookmarkDock(service: DockService) {
  const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

  class BookmarkDock extends HandlebarsApplicationMixin(ApplicationV2) {
    static override DEFAULT_OPTIONS: ApplicationV2Options = {
      id: `${MODULE_ID}-bookmark-dock`,
      classes: ["loreframe", "loreframe-dock"],
      tag: "aside",
      window: {
        frame: false,
        positioned: false,
      },
      actions: {
        toggleDrawer: action((dock) => dock.#toggleDrawer()),
        togglePinnedOpen: action(() => service.setPinnedOpen(!service.getState().pinnedOpen)),
        toggleHideCompleted: action(() =>
          service.setHideCompletedQuests(!service.getState().hideCompletedQuests),
        ),
        createStack: action((dock) => dock.#promptCreateStack()),
        renameStack: action((dock, target) => dock.#promptRenameStack(target)),
        dissolveStack: action((_dock, target) => {
          const entryId = entryIdOf(target);
          return entryId ? service.dissolve(entryId) : undefined;
        }),
        toggleCollapse: action((_dock, target) => {
          const subfolderUuid = target.dataset.subfolderUuid;
          const rootId = target.dataset.rootId || entryIdOf(target);
          return rootId ? service.toggleCollapse(rootId, subfolderUuid) : undefined;
        }),
        toggleInherit: action((_dock, target) => {
          const entryId = entryIdOf(target);
          return entryId ? service.toggleInheritStructure(entryId) : undefined;
        }),
        toggleQuestMode: action((_dock, target) => {
          const entryId = entryIdOf(target);
          const current = target.dataset.questView === "true";
          return entryId ? service.toggleQuestMode(entryId, current) : undefined;
        }),
        moveUp: action((_dock, target) => {
          const entryId = entryIdOf(target);
          return entryId ? service.stepOrder(entryId, -1) : undefined;
        }),
        moveDown: action((_dock, target) => {
          const entryId = entryIdOf(target);
          return entryId ? service.stepOrder(entryId, 1) : undefined;
        }),
        unstackItem: action((_dock, target) => {
          const entryId = entryIdOf(target);
          return entryId ? service.unstack(entryId) : undefined;
        }),
        removeEntry: action((_dock, target) => {
          const entryId = entryIdOf(target);
          return entryId ? service.removeEntry(entryId) : undefined;
        }),
        openPinned: action((_dock, target) => {
          const uuid = uuidOf(target);
          return uuid ? service.openPinned(uuid) : undefined;
        }),
        openQuestPage: action((_dock, target) => {
          const questEl = target.closest<HTMLElement>("[data-journal-uuid][data-page-id]");
          const uuid = questEl?.dataset.journalUuid;
          const pageId = questEl?.dataset.pageId;
          return uuid && pageId ? service.openPinned(uuid, pageId) : undefined;
        }),
        toggleObjective: action((dock, target) => dock.#toggleObjective(target)),
      },
    };

    static override PARTS: HandlebarsParts = {
      dock: {
        root: true,
        template: `${TEMPLATE_DIR}/bookmark-dock.hbs`,
        scrollable: [".loreframe-dock__body"],
        templates: [`${TEMPLATE_DIR}/bookmark-dock-item.hbs`, `${TEMPLATE_DIR}/bookmark-dock-folder.hbs`],
      },
    };

    #expanded = false;
    #pinnedOpen = false;
    #hoverTimer: ReturnType<typeof setTimeout> | null = null;
    #internalDrag: InternalDragPayload | null = null;
    #rootController: AbortController | null = null;
    #unsubscribe: (() => void) | null = null;
    #renderQueued = false;

    override async _prepareContext() {
      const model = await service.buildViewModel();
      this.#pinnedOpen = model.pinnedOpen;
      return {
        ...model,
        isManualSort: model.sortMode === "manual",
        sortOptions: SORT_OPTIONS,
      };
    }

    override _attachPartListeners(partId: string, htmlElement: HTMLElement): void {
      if (partId !== "dock") return;
      this.#bindRootEventsOnce(htmlElement);
      this.#syncOpenAttributes();
    }

    override async close(options?: object): Promise<this> {
      this.#clearHoverTimer();
      this.#rootController?.abort();
      this.#rootController = null;
      this.#unsubscribe?.();
      this.#unsubscribe = null;
      return super.close(options);
    }

    #bindRootEventsOnce(root: HTMLElement): void {
      if (this.#rootController) return;
      const controller = new AbortController();
      this.#rootController = controller;
      const { signal } = controller;

      this.#unsubscribe = service.onChange(() => this.#scheduleRender());

      root.addEventListener(
        "pointerenter",
        (event) => {
          if (event.pointerType === "touch") return;
          this.#openTemporary();
        },
        { signal },
      );

      root.addEventListener(
        "pointerleave",
        (event) => {
          if (event.pointerType === "touch") return;
          this.#scheduleHoverClose();
        },
        { signal },
      );

      root.addEventListener(
        "keydown",
        (event) => {
          if (event.key !== "Escape") return;
          if (!this.#expanded) return;
          this.#clearHoverTimer();
          this.#expanded = false;
          this.#syncOpenAttributes();
          const active = document.activeElement;
          if (active instanceof HTMLElement && root.contains(active)) active.blur();
        },
        { signal },
      );

      root.addEventListener(
        "change",
        (event) => {
          const target = event.target;
          if (!(target instanceof HTMLSelectElement) || target.name !== "sortMode") return;
          void service.setSortMode(target.value as DockSortMode);
        },
        { signal },
      );

      root.addEventListener(
        "dragstart",
        (event) => {
          const itemEl = (event.target as HTMLElement | null)?.closest<HTMLElement>(
            "[data-entry-id][data-entry-kind]",
          );
          if (!itemEl || !event.dataTransfer) return;
          const entryId = itemEl.dataset.entryId ?? "";
          const kind = itemEl.dataset.entryKind ?? "";
          const uuid = itemEl.dataset.uuid ?? "";
          if (!entryId || !kind) return;
          this.#internalDrag = { entryId, kind, uuid };
          event.dataTransfer.effectAllowed = "copyMove";
          event.dataTransfer.setData(DOCK_DRAG_MIME, JSON.stringify(this.#internalDrag));
          if (uuid && kind !== "stack") {
            event.dataTransfer.setData("text/plain", JSON.stringify({ type: "Document", uuid }));
          }
        },
        { signal },
      );

      root.addEventListener(
        "dragend",
        () => {
          this.#internalDrag = null;
          this.#clearDropIndicators();
        },
        { signal },
      );

      root.addEventListener(
        "dragenter",
        (event) => {
          if (!this.#canAcceptDrag(event)) return;
          this.#openTemporary();
        },
        { signal },
      );

      root.addEventListener(
        "dragover",
        (event) => {
          if (!this.#canAcceptDrag(event)) return;
          event.preventDefault();
          if (event.dataTransfer) {
            event.dataTransfer.dropEffect = this.#internalDrag ? "move" : "copy";
          }
          this.#openTemporary();
          this.#highlightDropTarget(event);
        },
        { signal },
      );

      root.addEventListener(
        "dragleave",
        (event) => {
          const next = event.relatedTarget as Node | null;
          if (next && root.contains(next)) return;
          this.#clearDropIndicators();
          if (!this.#internalDrag) this.#scheduleHoverClose();
        },
        { signal },
      );

      root.addEventListener(
        "drop",
        (event) => {
          void this.#handleDrop(event);
        },
        { signal },
      );
    }

    #scheduleRender(): void {
      if (this.#renderQueued || !this.rendered) return;
      this.#renderQueued = true;
      queueMicrotask(() => {
        this.#renderQueued = false;
        if (this.rendered) void this.render({ force: true });
      });
    }

    #openTemporary(): void {
      this.#clearHoverTimer();
      if (this.#expanded) return;
      this.#expanded = true;
      this.#syncOpenAttributes();
    }

    #scheduleHoverClose(): void {
      this.#clearHoverTimer();
      this.#hoverTimer = setTimeout(() => {
        this.#hoverTimer = null;
        if (this.#internalDrag) return;
        const active = document.activeElement;
        if (
          active instanceof HTMLElement &&
          this.element.contains(active) &&
          active.matches("select, input")
        ) {
          return;
        }
        this.#expanded = false;
        this.#syncOpenAttributes();
      }, HOVER_CLOSE_DELAY_MS);
    }

    #clearHoverTimer(): void {
      if (this.#hoverTimer === null) return;
      clearTimeout(this.#hoverTimer);
      this.#hoverTimer = null;
    }

    #toggleDrawer(): void {
      this.#clearHoverTimer();
      if (this.#pinnedOpen) {
        this.#expanded = false;
        void service.setPinnedOpen(false);
        return;
      }
      this.#expanded = !this.#expanded;
      this.#syncOpenAttributes();
    }

    #syncOpenAttributes(): void {
      const el = this.element;
      if (!el) return;
      el.setAttribute("data-expanded", String(this.#expanded));
      el.setAttribute("data-pinned-open", String(this.#pinnedOpen));
      const handle = el.querySelector<HTMLButtonElement>('[data-action="toggleDrawer"]');
      handle?.setAttribute("aria-expanded", String(this.#expanded || this.#pinnedOpen));
    }

    #canAcceptDrag(event: DragEvent): boolean {
      if (this.#internalDrag) return true;
      const types = event.dataTransfer?.types;
      return Boolean(types && (types.includes("text/plain") || types.includes(DOCK_DRAG_MIME)));
    }

    #resolveDropIntent(event: DragEvent): DropIntent | null {
      const target = event.target as HTMLElement | null;
      if (!target) return null;

      const internal = this.#internalDrag;
      const unstackZone = target.closest<HTMLElement>('[data-drop-zone="unstack"]');
      if (unstackZone) {
        if (internal?.kind === "item") return { kind: "unstack", element: unstackZone };
        return { kind: "root", element: unstackZone };
      }

      const dropItem = target.closest<HTMLElement>("[data-drop-item]");
      const dropStack = target.closest<HTMLElement>("[data-drop-stack]");
      const dropEntry = target.closest<HTMLElement>("[data-entry-id]");

      // Dragging an unstackable container (stack or folder): only reorder at root.
      if (internal && internal.kind !== "item") {
        const rootEntry =
          dropEntry?.parentElement?.closest<HTMLElement>(".loreframe-dock__list > [data-entry-id]") ??
          (dropEntry?.closest(".loreframe-dock__list") ? dropEntry : null);
        if (rootEntry && rootEntry.dataset.entryId && rootEntry.dataset.entryId !== internal.entryId) {
          const rect = rootEntry.getBoundingClientRect();
          const after = event.clientY > rect.top + rect.height / 2;
          return { kind: "reorder", targetId: rootEntry.dataset.entryId, after, element: rootEntry };
        }
        return null;
      }

      // Dropping inside a stack container (onto a nested item or into stack body/header).
      if (dropStack) {
        const stackId = dropStack.dataset.dropStack ?? "";
        if (!stackId) return null;
        if (dropItem && dropItem.dataset.dropItem !== internal?.entryId) {
          const itemId = dropItem.dataset.dropItem ?? null;
          if (itemId) return { kind: "stack", stackId, beforeItemId: itemId, element: dropStack };
        }
        const stackCard = dropStack.closest<HTMLElement>(".loreframe-dock__stack") ?? dropStack;
        return { kind: "stack", stackId, beforeItemId: null, element: stackCard };
      }

      // Dropping onto a root unstacked item: top/bottom edge reorders in manual mode; center stacks.
      if (dropItem && dropItem.dataset.dropItem) {
        const targetId = dropItem.dataset.dropItem;
        if (internal?.entryId === targetId) return null;
        const rect = dropItem.getBoundingClientRect();
        const relY = rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0.5;
        if (internal && service.getState().sortMode === "manual" && (relY < 0.25 || relY > 0.75)) {
          return { kind: "reorder", targetId, after: relY > 0.75, element: dropItem };
        }
        return { kind: "stackOnto", targetItemId: targetId, element: dropItem };
      }

      // Reordering past another top-level entry (folder or stack) when dragging a dock item.
      if (
        internal?.kind === "item" &&
        dropEntry?.dataset.entryId &&
        dropEntry.dataset.entryId !== internal.entryId
      ) {
        const rect = dropEntry.getBoundingClientRect();
        const after = event.clientY > rect.top + rect.height / 2;
        return { kind: "reorder", targetId: dropEntry.dataset.entryId, after, element: dropEntry };
      }

      const body = this.element.querySelector<HTMLElement>('[data-drop-zone="root"]');
      return body ? { kind: "root", element: body } : null;
    }

    #highlightDropTarget(event: DragEvent): void {
      this.#clearDropIndicators();
      const intent = this.#resolveDropIntent(event);
      if (!intent) return;
      if (intent.kind === "reorder") {
        intent.element.setAttribute("data-drop-state", intent.after ? "after" : "before");
      } else if (intent.kind !== "root") {
        intent.element.setAttribute("data-drop-state", "over");
      }
    }

    #clearDropIndicators(): void {
      for (const el of this.element?.querySelectorAll("[data-drop-state]") ?? []) {
        el.removeAttribute("data-drop-state");
      }
    }

    async #handleDrop(event: DragEvent): Promise<void> {
      const intent = this.#resolveDropIntent(event);
      this.#clearDropIndicators();

      const internal = this.#internalDrag ?? parseInternalDrag(event.dataTransfer?.getData(DOCK_DRAG_MIME));
      this.#internalDrag = null;

      if (internal) {
        event.preventDefault();
        event.stopPropagation();
        await this.#applyInternalDrop(internal, intent);
        return;
      }

      const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
      const uuid = typeof data.uuid === "string" ? data.uuid : "";
      const type = typeof data.type === "string" ? data.type : undefined;
      if (!uuid) return;

      event.preventDefault();
      event.stopPropagation();

      if (type === "Folder") {
        await service.pinByUuid(uuid, "Folder");
        return;
      }

      if (intent?.kind === "stack") {
        await service.pinByUuid(uuid, type, intent.stackId);
        return;
      }

      if (intent?.kind === "stackOnto") {
        const added = await service.pinByUuid(uuid, type);
        if (added) {
          const created = service.getState().entries.at(-1);
          if (created?.kind === "item") {
            await service.stackOnto(created.id, intent.targetItemId);
          }
        }
        return;
      }

      await service.pinByUuid(uuid, type);
    }

    async #applyInternalDrop(drag: InternalDragPayload, intent: DropIntent | null): Promise<void> {
      if (!intent) return;
      if (intent.kind === "unstack") {
        await service.unstack(drag.entryId);
        return;
      }
      if (intent.kind === "stack") {
        await service.moveOrder(drag.entryId, intent.beforeItemId, intent.stackId);
        return;
      }
      if (intent.kind === "stackOnto") {
        await service.stackOnto(drag.entryId, intent.targetItemId);
        return;
      }
      if (intent.kind === "reorder") {
        const targetId = resolveReorderTargetId(service, intent.targetId, intent.after);
        await service.moveOrder(drag.entryId, targetId, null);
      }
    }

    async #promptCreateStack(): Promise<void> {
      const name = await promptStackName(
        localize("LOREFRAME.Dock.CreateStack"),
        localize("LOREFRAME.Dock.StackNameLabel"),
        localize("LOREFRAME.Dock.DefaultStackName"),
      );
      if (name) await service.createNewStack(name);
    }

    async #promptRenameStack(target: HTMLElement): Promise<void> {
      const stackId = entryIdOf(target);
      if (!stackId) return;
      const existing = service.getState().entries.find((e) => e.kind === "stack" && e.id === stackId);
      const currentName = existing?.kind === "stack" ? existing.name : "";
      const name = await promptStackName(
        localize("LOREFRAME.Dock.RenameStack"),
        localize("LOREFRAME.Dock.StackNameLabel"),
        currentName,
      );
      if (name) await service.renameStackById(stackId, name);
    }

    async #toggleObjective(target: HTMLElement): Promise<void> {
      const questEl = target.closest<HTMLElement>("[data-journal-uuid][data-page-id][data-instance-id]");
      if (!questEl) return;
      const journalUuid = questEl.dataset.journalUuid ?? "";
      const pageId = questEl.dataset.pageId ?? "";
      const instanceId = questEl.dataset.instanceId ?? "";
      const itemIndex = Number(target.dataset.itemIndex);
      if (!journalUuid || !pageId || !instanceId || !Number.isInteger(itemIndex)) return;
      const nextChecked = target.getAttribute("aria-checked") !== "true";
      const ok = await service.toggleQuestObjective(journalUuid, pageId, instanceId, itemIndex, nextChecked);
      if (!ok) logger.debug(`Checklist objective update skipped for ${instanceId}#${itemIndex}`);
    }
  }

  return BookmarkDock;

  function action(
    fn: (app: BookmarkDock, target: HTMLElement, event: PointerEvent) => unknown,
  ): NonNullable<ApplicationV2Options["actions"]>[string] {
    return function (this: ApplicationV2Instance, event: PointerEvent, target: HTMLElement) {
      return fn(this as BookmarkDock, target, event);
    };
  }
}

function entryIdOf(target: HTMLElement): string | undefined {
  return target.closest<HTMLElement>("[data-entry-id]")?.dataset.entryId;
}

function uuidOf(target: HTMLElement): string | undefined {
  return target.closest<HTMLElement>("[data-uuid]")?.dataset.uuid;
}

function localize(key: string): string {
  return game.i18n.localize(key);
}

function parseInternalDrag(raw: string | undefined): InternalDragPayload | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Partial<InternalDragPayload>;
    if (typeof data.entryId === "string" && typeof data.kind === "string") {
      return { entryId: data.entryId, kind: data.kind, uuid: typeof data.uuid === "string" ? data.uuid : "" };
    }
  } catch {
    return null;
  }
  return null;
}

function resolveReorderTargetId(
  service: DockService,
  targetId: string | null,
  after: boolean,
): string | null {
  if (!targetId || !after) return targetId;
  const entries = service.getState().entries;
  const idx = entries.findIndex((e) => e.id === targetId);
  if (idx < 0) return targetId;
  return entries[idx + 1]?.id ?? null;
}

async function promptStackName(title: string, label: string, initialValue: string): Promise<string | null> {
  const result = await foundry.applications.api.DialogV2.wait({
    window: { title, icon: "fa-solid fa-layer-group" },
    classes: ["loreframe", "loreframe-dock-prompt"],
    content: `
      <div class="form-group">
        <label>${escapeHtml(label)}</label>
        <input type="text" name="stackName" value="${escapeHtml(initialValue)}" autofocus>
      </div>`,
    modal: true,
    buttons: [
      {
        action: "save",
        label: localize("LOREFRAME.UserTemplates.Save"),
        icon: "fa-solid fa-check",
        default: true,
        callback: (_event, button) =>
          button.form?.querySelector<HTMLInputElement>('input[name="stackName"]')?.value?.trim() ?? "",
      },
      { action: "cancel", label: localize("COMMON.Cancel"), icon: "fa-solid fa-xmark" },
    ],
  });
  return typeof result === "string" && result.trim() ? result.trim() : null;
}
