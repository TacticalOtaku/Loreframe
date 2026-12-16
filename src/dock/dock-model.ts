const DOCK_SCHEMA_VERSION = 1;
const DOCK_STACK_NAME_MAX = 80;

export type DockSortMode = "manual" | "name" | "type" | "recent";

export interface DockItemEntry {
  kind: "item";
  id: string;
  uuid: string;
  docType: string;
  label?: string;
  addedAt: number;
  questView?: boolean;
}

export interface DockStackEntry {
  kind: "stack";
  id: string;
  name: string;
  collapsed: boolean;
  addedAt: number;
  items: DockItemEntry[];
}

export interface DockFolderEntry {
  kind: "folder";
  id: string;
  uuid: string;
  name?: string;
  collapsed: boolean;
  collapsedFolders: string[];
  inheritStructure: boolean;
  questOverrides?: Record<string, boolean>;
  addedAt: number;
}

export type DockEntry = DockItemEntry | DockStackEntry | DockFolderEntry;

export interface DockState {
  schemaVersion: typeof DOCK_SCHEMA_VERSION;
  pinnedOpen: boolean;
  sortMode: DockSortMode;
  hideCompletedQuests: boolean;
  entries: DockEntry[];
}

const VALID_SORT_MODES = new Set<DockSortMode>(["manual", "name", "type", "recent"]);

export function emptyDockState(): DockState {
  return {
    schemaVersion: DOCK_SCHEMA_VERSION,
    pinnedOpen: false,
    sortMode: "manual",
    hideCompletedQuests: false,
    entries: [],
  };
}

export function sanitizeDockState(raw: unknown): DockState {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return emptyDockState();
  const data = raw as Record<string, unknown>;
  const sortMode =
    typeof data.sortMode === "string" && VALID_SORT_MODES.has(data.sortMode as DockSortMode)
      ? (data.sortMode as DockSortMode)
      : "manual";
  const entries = Array.isArray(data.entries) ? data.entries.flatMap((e) => sanitizeEntry(e) ?? []) : [];
  return {
    schemaVersion: DOCK_SCHEMA_VERSION,
    pinnedOpen: data.pinnedOpen === true,
    sortMode,
    hideCompletedQuests: data.hideCompletedQuests === true,
    entries,
  };
}

function sanitizeItem(raw: unknown): DockItemEntry | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.kind !== "item" || typeof r.id !== "string" || !r.id) return null;
  if (typeof r.uuid !== "string" || !r.uuid) return null;
  if (typeof r.docType !== "string" || !r.docType) return null;
  return {
    kind: "item",
    id: r.id,
    uuid: r.uuid,
    docType: r.docType,
    ...(typeof r.label === "string" && r.label ? { label: r.label } : {}),
    addedAt: typeof r.addedAt === "number" && Number.isFinite(r.addedAt) ? r.addedAt : 0,
    ...(typeof r.questView === "boolean" ? { questView: r.questView } : {}),
  };
}

function sanitizeEntry(raw: unknown): DockEntry | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.kind === "item") return sanitizeItem(r);
  if (r.kind === "stack") {
    if (typeof r.id !== "string" || !r.id || typeof r.name !== "string") return null;
    const name = r.name.trim().slice(0, DOCK_STACK_NAME_MAX);
    if (!name) return null;
    const items = Array.isArray(r.items) ? r.items.flatMap((i) => sanitizeItem(i) ?? []) : [];
    return {
      kind: "stack",
      id: r.id,
      name,
      collapsed: r.collapsed === true,
      addedAt: typeof r.addedAt === "number" && Number.isFinite(r.addedAt) ? r.addedAt : 0,
      items,
    };
  }
  if (r.kind === "folder") {
    if (typeof r.id !== "string" || !r.id || typeof r.uuid !== "string" || !r.uuid) return null;
    const collapsedFolders = Array.isArray(r.collapsedFolders)
      ? r.collapsedFolders.filter((u): u is string => typeof u === "string" && u.length > 0)
      : [];
    const questOverrides = sanitizeQuestOverrides(r.questOverrides);
    return {
      kind: "folder",
      id: r.id,
      uuid: r.uuid,
      ...(typeof r.name === "string" && r.name ? { name: r.name } : {}),
      collapsed: r.collapsed === true,
      collapsedFolders,
      inheritStructure: r.inheritStructure !== false,
      ...(questOverrides ? { questOverrides } : {}),
      addedAt: typeof r.addedAt === "number" && Number.isFinite(r.addedAt) ? r.addedAt : 0,
    };
  }
  return null;
}

function sanitizeQuestOverrides(raw: unknown): Record<string, boolean> | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const result: Record<string, boolean> = {};
  let hasAny = false;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (key && typeof value === "boolean") {
      result[key] = value;
      hasAny = true;
    }
  }
  return hasAny ? result : undefined;
}

export function isPinnedUuid(state: DockState, uuid: string): boolean {
  for (const entry of state.entries) {
    if (entry.kind === "item" && entry.uuid === uuid) return true;
    if (entry.kind === "folder" && entry.uuid === uuid) return true;
    if (entry.kind === "stack" && entry.items.some((item) => item.uuid === uuid)) return true;
  }
  return false;
}

function findItemById(state: DockState, itemId: string): DockItemEntry | null {
  for (const entry of state.entries) {
    if (entry.kind === "item" && entry.id === itemId) return entry;
    if (entry.kind === "stack") {
      const hit = entry.items.find((i) => i.id === itemId);
      if (hit) return hit;
    }
  }
  return null;
}

export function pinDocument(
  state: DockState,
  input: {
    uuid: string;
    docType: string;
    label?: string;
    questView?: boolean;
    targetStackId?: string;
  },
  newId: () => string,
  now: number,
): { state: DockState; item: DockItemEntry; added: boolean } {
  const existing = findItemByUuid(state, input.uuid);
  if (existing) return { state, item: existing, added: false };

  const item: DockItemEntry = {
    kind: "item",
    id: `pin-${newId()}`,
    uuid: input.uuid,
    docType: input.docType,
    ...(input.label ? { label: input.label } : {}),
    addedAt: now,
    ...(input.questView !== undefined ? { questView: input.questView } : {}),
  };

  if (input.targetStackId && state.entries.some((e) => e.kind === "stack" && e.id === input.targetStackId)) {
    return {
      added: true,
      item,
      state: {
        ...state,
        entries: state.entries.map((entry) =>
          entry.kind === "stack" && entry.id === input.targetStackId
            ? { ...entry, collapsed: false, items: [...entry.items, item] }
            : entry,
        ),
      },
    };
  }

  return {
    added: true,
    item,
    state: { ...state, entries: [...state.entries, item] },
  };
}

export function pinFolder(
  state: DockState,
  input: { uuid: string; name?: string; inheritStructure?: boolean },
  newId: () => string,
  now: number,
): { state: DockState; folder: DockFolderEntry; added: boolean } {
  const existing = state.entries.find(
    (e): e is DockFolderEntry => e.kind === "folder" && e.uuid === input.uuid,
  );
  if (existing) return { state, folder: existing, added: false };

  const folder: DockFolderEntry = {
    kind: "folder",
    id: `fld-${newId()}`,
    uuid: input.uuid,
    ...(input.name ? { name: input.name } : {}),
    collapsed: false,
    collapsedFolders: [],
    inheritStructure: input.inheritStructure !== false,
    addedAt: now,
  };
  return {
    added: true,
    folder,
    state: { ...state, entries: [...state.entries, folder] },
  };
}

export function unpinByUuid(state: DockState, uuid: string): DockState {
  const entries: DockEntry[] = [];
  for (const entry of state.entries) {
    if (entry.kind === "item" && entry.uuid === uuid) continue;
    if (entry.kind === "folder" && entry.uuid === uuid) continue;
    if (entry.kind === "stack") {
      entries.push({ ...entry, items: entry.items.filter((i) => i.uuid !== uuid) });
      continue;
    }
    entries.push(entry);
  }
  return { ...state, entries };
}

export function removeEntryById(state: DockState, entryId: string): DockState {
  const entries: DockEntry[] = [];
  for (const entry of state.entries) {
    if (entry.id === entryId) continue;
    if (entry.kind === "stack") {
      entries.push({ ...entry, items: entry.items.filter((i) => i.id !== entryId) });
      continue;
    }
    entries.push(entry);
  }
  return { ...state, entries };
}

export function createStack(
  state: DockState,
  name: string,
  newId: () => string,
  now: number,
  items: DockItemEntry[] = [],
): { state: DockState; stack: DockStackEntry } {
  const clean = name.trim().slice(0, DOCK_STACK_NAME_MAX) || "Stack";
  const stack: DockStackEntry = {
    kind: "stack",
    id: `stk-${newId()}`,
    name: clean,
    collapsed: false,
    addedAt: now,
    items,
  };
  return { state: { ...state, entries: [...state.entries, stack] }, stack };
}

/** Combine an existing item (from root or another stack) onto another item or stack. */
export function stackItemOnto(
  state: DockState,
  sourceItemId: string,
  targetId: string,
  defaultStackName: string,
  newId: () => string,
  now: number,
): DockState {
  if (sourceItemId === targetId) return state;
  const source = findItemById(state, sourceItemId);
  if (!source) return state;

  const targetEntry = state.entries.find((e) => e.id === targetId);
  const targetParentStack = state.entries.find(
    (e): e is DockStackEntry => e.kind === "stack" && e.items.some((i) => i.id === targetId),
  );

  // Target is a stack or an item already inside a stack -> move source into that stack.
  const destinationStack = targetEntry?.kind === "stack" ? targetEntry : targetParentStack;
  if (destinationStack) {
    const cleaned = removeEntryById(state, sourceItemId);
    return {
      ...cleaned,
      entries: cleaned.entries.map((entry) =>
        entry.kind === "stack" && entry.id === destinationStack.id
          ? { ...entry, collapsed: false, items: [...entry.items, source] }
          : entry,
      ),
    };
  }

  // Target is a root item -> replace target item with a new stack containing [target, source].
  if (targetEntry?.kind === "item") {
    const cleaned = removeEntryById(state, sourceItemId);
    const stack: DockStackEntry = {
      kind: "stack",
      id: `stk-${newId()}`,
      name: defaultStackName.trim().slice(0, DOCK_STACK_NAME_MAX) || "Stack",
      collapsed: false,
      addedAt: now,
      items: [targetEntry, source],
    };
    return {
      ...cleaned,
      entries: cleaned.entries.map((entry) => (entry.id === targetEntry.id ? stack : entry)),
    };
  }

  return state;
}

export function unstackItem(state: DockState, itemId: string): DockState {
  const stack = state.entries.find(
    (e): e is DockStackEntry => e.kind === "stack" && e.items.some((i) => i.id === itemId),
  );
  if (!stack) return state;
  const item = stack.items.find((i) => i.id === itemId);
  if (!item) return state;

  const entries: DockEntry[] = [];
  for (const entry of state.entries) {
    if (entry.kind === "stack" && entry.id === stack.id) {
      const remaining = entry.items.filter((i) => i.id !== itemId);
      if (remaining.length) entries.push({ ...entry, items: remaining });
      entries.push(item);
    } else {
      entries.push(entry);
    }
  }
  return { ...state, entries };
}

export function dissolveStack(state: DockState, stackId: string): DockState {
  const entries: DockEntry[] = [];
  for (const entry of state.entries) {
    if (entry.kind === "stack" && entry.id === stackId) entries.push(...entry.items);
    else entries.push(entry);
  }
  return { ...state, entries };
}

export function renameStack(state: DockState, stackId: string, name: string): DockState {
  const clean = name.trim().slice(0, DOCK_STACK_NAME_MAX);
  if (!clean) return state;
  return {
    ...state,
    entries: state.entries.map((e) => (e.kind === "stack" && e.id === stackId ? { ...e, name: clean } : e)),
  };
}

export function toggleCollapsed(state: DockState, entryId: string, subfolderUuid?: string): DockState {
  return {
    ...state,
    entries: state.entries.map((entry) => {
      if (entry.id !== entryId) return entry;
      if (entry.kind === "stack") return { ...entry, collapsed: !entry.collapsed };
      if (entry.kind === "folder") {
        if (!subfolderUuid || subfolderUuid === entry.uuid) return { ...entry, collapsed: !entry.collapsed };
        const has = entry.collapsedFolders.includes(subfolderUuid);
        const collapsedFolders = has
          ? entry.collapsedFolders.filter((u) => u !== subfolderUuid)
          : [...entry.collapsedFolders, subfolderUuid];
        return { ...entry, collapsedFolders };
      }
      return entry;
    }),
  };
}

export function toggleFolderInheritance(state: DockState, folderEntryId: string): DockState {
  return {
    ...state,
    entries: state.entries.map((entry) =>
      entry.kind === "folder" && entry.id === folderEntryId
        ? { ...entry, inheritStructure: !entry.inheritStructure }
        : entry,
    ),
  };
}

export function toggleItemQuestView(state: DockState, itemId: string, currentValue: boolean): DockState {
  const nextValue = !currentValue;
  return {
    ...state,
    entries: state.entries.map((entry) => {
      if (entry.kind === "item" && entry.id === itemId) return { ...entry, questView: nextValue };
      if (entry.kind === "stack") {
        return {
          ...entry,
          items: entry.items.map((item) => (item.id === itemId ? { ...item, questView: nextValue } : item)),
        };
      }
      if (entry.kind === "folder" && itemId.startsWith(`${entry.id}:`)) {
        const docUuid = itemId.slice(entry.id.length + 1);
        if (!docUuid) return entry;
        return {
          ...entry,
          questOverrides: { ...(entry.questOverrides ?? {}), [docUuid]: nextValue },
        };
      }
      return entry;
    }),
  };
}

/** Reorder a top-level entry or an item inside a stack by `delta` (-1 up, +1 down). */
export function stepEntryOrder(state: DockState, entryId: string, delta: -1 | 1): DockState {
  const rootIndex = state.entries.findIndex((e) => e.id === entryId);
  if (rootIndex >= 0) {
    const moved = shift(state.entries, rootIndex, delta);
    return moved === state.entries ? state : { ...state, sortMode: "manual", entries: moved };
  }
  for (const entry of state.entries) {
    if (entry.kind !== "stack") continue;
    const itemIndex = entry.items.findIndex((i) => i.id === entryId);
    if (itemIndex < 0) continue;
    const moved = shift(entry.items, itemIndex, delta);
    if (moved === entry.items) return state;
    return {
      ...state,
      sortMode: "manual",
      entries: state.entries.map((e) => (e.id === entry.id ? { ...entry, items: moved } : e)),
    };
  }
  return state;
}

/** Move `entryId` before `targetId` (or to the end of `targetStackId` when moving into a stack). */
export function moveEntryOrder(
  state: DockState,
  entryId: string,
  targetId: string | null,
  targetStackId: string | null = null,
): DockState {
  if (entryId === targetId) return state;
  const rootEntry = state.entries.find((e) => e.id === entryId);
  const item = rootEntry?.kind === "item" ? rootEntry : findItemById(state, entryId);
  const movingEntry: DockEntry | undefined = rootEntry ?? item ?? undefined;
  if (!movingEntry) return state;

  // Stacks and folders can only sit at root.
  if (movingEntry.kind !== "item" && targetStackId) return state;

  const cleaned = removeEntryById(state, entryId);
  if (targetStackId && movingEntry.kind === "item") {
    return {
      ...cleaned,
      sortMode: "manual",
      entries: cleaned.entries.map((entry) => {
        if (entry.kind !== "stack" || entry.id !== targetStackId) return entry;
        const items = [...entry.items];
        const idx = targetId ? items.findIndex((i) => i.id === targetId) : -1;
        if (idx >= 0) items.splice(idx, 0, movingEntry);
        else items.push(movingEntry);
        return { ...entry, collapsed: false, items };
      }),
    };
  }

  const entries = [...cleaned.entries];
  const idx = targetId ? entries.findIndex((e) => e.id === targetId) : -1;
  if (idx >= 0) entries.splice(idx, 0, movingEntry);
  else entries.push(movingEntry);
  return { ...cleaned, sortMode: "manual", entries };
}

export function sortWithMode<T>(
  items: readonly T[],
  mode: DockSortMode,
  meta: (item: T) => { name: string; type: string; addedAt: number },
): T[] {
  if (mode === "manual") return [...items];
  const indexed = items.map((item, idx) => ({ item, idx, ...meta(item) }));
  indexed.sort((a, b) => {
    if (mode === "name") return a.name.localeCompare(b.name) || a.idx - b.idx;
    if (mode === "type") return a.type.localeCompare(b.type) || a.name.localeCompare(b.name) || a.idx - b.idx;
    if (mode === "recent") return b.addedAt - a.addedAt || a.idx - b.idx;
    return a.idx - b.idx;
  });
  return indexed.map((x) => x.item);
}

function findItemByUuid(state: DockState, uuid: string): DockItemEntry | null {
  for (const entry of state.entries) {
    if (entry.kind === "item" && entry.uuid === uuid) return entry;
    if (entry.kind === "stack") {
      const hit = entry.items.find((i) => i.uuid === uuid);
      if (hit) return hit;
    }
  }
  return null;
}

function shift<T>(list: readonly T[], index: number, delta: -1 | 1): T[] {
  const next = index + delta;
  if (index < 0 || next < 0 || next >= list.length) return list as T[];
  const copy = [...list];
  const [moved] = copy.splice(index, 1);
  copy.splice(next, 0, moved as T);
  return copy;
}
