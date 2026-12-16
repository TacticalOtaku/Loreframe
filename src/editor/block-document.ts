import type { Node as PMNode, ResolvedPos } from "prosemirror-model";
import type { EditorState, Transaction } from "prosemirror-state";
import type { StateModule } from "./insert";
import { DATA_ATTR } from "../constants";
import { PLACEHOLDER_IMAGE } from "../content-templates/shared";
import { CLASS_PATTERN } from "../core/element-tree";
import { parseLink } from "../utils/links";
import type { TemplateRegistry } from "../core/template-registry";
import type { TemplateRenderer } from "../core/template-renderer";
import type { GalleryItem, LinkItem, LoreframeTemplateDefinition, TemplateValues } from "../types";
import { escapeHtml } from "../utils/html";
import { logger } from "../utils/logger";
import {
  getHtmlAttribute,
  getHtmlClasses,
  identityOf,
  isFoundrySecret,
  isLoreframeRoot,
  isSecretWrapper,
} from "./node-attrs";

/**
 * Block-level document operations used by the block toolbar and the inspector. Pure ProseMirror: no Foundry.
 */
export interface BlockLocation {
  templateId: string;
  instanceId: string;
  /** The Loreframe root node (`data-loreframe-template`). */
  root: PMNode;
  rootPos: number;
  /** The node that represents the whole block in the document: the secret wrapper, or the root itself. */
  host: PMNode;
  hostPos: number;
}

function locationFor(root: PMNode, rootPos: number, $root: ResolvedPos): BlockLocation {
  const wrapped = $root.depth > 0 && isSecretWrapper($root.parent);
  return {
    templateId: getHtmlAttribute(root, DATA_ATTR.template) ?? "",
    instanceId: getHtmlAttribute(root, DATA_ATTR.instance) ?? "",
    root,
    rootPos,
    host: wrapped ? $root.parent : root,
    hostPos: wrapped ? $root.before() : rootPos,
  };
}

/** The block with the given instance id, or null when it no longer exists. */
export function locateBlock(doc: PMNode, instanceId: string): BlockLocation | null {
  let found: BlockLocation | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (isLoreframeRoot(node) && getHtmlAttribute(node, DATA_ATTR.instance) === instanceId) {
      found = locationFor(node, pos, doc.resolve(pos));
      return false;
    }
    return true;
  });
  return found;
}

/** The innermost block that contains `$pos` (slots do not stop the search: the toolbar targets the nearest block). */
export function blockAt($pos: ResolvedPos): BlockLocation | null {
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth);
    if (isLoreframeRoot(node)) {
      const rootPos = $pos.before(depth);
      return locationFor(node, rootPos, $pos.doc.resolve(rootPos));
    }
  }
  return null;
}

/* -------------------------------------------- */
/*  Versions                                    */
/* -------------------------------------------- */

export type BlockVersionState = "current" | "outdated" | "newer" | "invalid";

const VERSION_PATTERN = /^[1-9]\d*$/;

/**
 * How a block's stored version relates to its registered template. Only current blocks may be rebuilt: rendering an
 * outdated, newer or invalid block with this template would destroy its markup.
 */
export function blockVersionState(root: PMNode, definition: LoreframeTemplateDefinition): BlockVersionState {
  const raw = getHtmlAttribute(root, DATA_ATTR.version);
  if (raw === undefined || !VERSION_PATTERN.test(raw)) return "invalid";
  const version = Number(raw);
  if (version === definition.version) return "current";
  return version < definition.version ? "outdated" : "newer";
}

/* -------------------------------------------- */
/*  Reading values                              */
/* -------------------------------------------- */

/** First node inside `root` for every `field` and `slot` in one pass, skipping nested blocks. */
function indexRegions(root: PMNode): { fields: Map<string, PMNode[]>; slots: Map<string, PMNode> } {
  const fields = new Map<string, PMNode[]>();
  const slots = new Map<string, PMNode>();
  root.descendants((node) => {
    if (isLoreframeRoot(node)) return false;
    const field = getHtmlAttribute(node, DATA_ATTR.field);
    if (field !== undefined) {
      let bucket = fields.get(field);
      if (!bucket) {
        bucket = [];
        fields.set(field, bucket);
      }
      bucket.push(node);
      return false;
    }
    const slot = getHtmlAttribute(node, DATA_ATTR.slot);
    if (slot !== undefined) {
      if (!slots.has(slot)) slots.set(slot, node);
      return false;
    }
    return true;
  });
  return { fields, slots };
}

function firstImage(node: PMNode): PMNode | null {
  let found: PMNode | null = null;
  node.descendants((child) => {
    if (found) return false;
    if (child.type.name === "image") found = child;
    return !found;
  });
  return found;
}

function imageSource(image: PMNode | null): string {
  const src: unknown = image?.attrs.src;
  return typeof src === "string" && src !== PLACEHOLDER_IMAGE ? src : "";
}

function textAttr(node: PMNode | null, name: string): string {
  const value: unknown = node?.attrs[name];
  return typeof value === "string" ? value : "";
}

function readItems(region: PMNode): GalleryItem[] {
  const items: GalleryItem[] = [];
  region.forEach((figure) => {
    if (figure.type.name !== "figure") return;
    const image = firstImage(figure);
    let caption = "";
    figure.forEach((child) => {
      if (child.type.name === "figcaption") caption = child.textContent;
    });
    items.push({ src: imageSource(image), alt: textAttr(image, "alt"), caption });
  });
  return items;
}

function readLinks(region: PMNode): LinkItem[] {
  const items: LinkItem[] = [];
  region.forEach((item) => {
    if (item.type.name !== "list_item") return;
    // Every textblock counts, including nested lists the author added, so nothing is dropped from the note.
    const paragraphs: string[] = [];
    item.descendants((child) => {
      if (!child.isTextblock) return true;
      paragraphs.push(child.textContent);
      return false;
    });
    const [link = "", ...notes] = paragraphs;
    const parsed = parseLink(link);
    if (!parsed.uuid && !parsed.label) return;
    items.push({ ...parsed, note: notes.join(" ").trim() });
  });
  return items;
}

/**
 * Property values of a block as stored in the document. Rich-text fields are not read: they are edited in the
 * Journal editor and preserved by `rebuildBlockTransaction`.
 */
export function readBlockValues(root: PMNode, definition: LoreframeTemplateDefinition): TemplateValues {
  const values: TemplateValues = {};
  const { fields } = indexRegions(root);
  for (const field of definition.fields ?? []) {
    switch (field.type) {
      case "select":
      case "boolean": {
        const raw = getHtmlAttribute(root, `${DATA_ATTR.optionPrefix}${field.id}`);
        if (raw === undefined) break;
        values[field.id] = field.type === "boolean" ? raw === "true" : raw;
        break;
      }
      case "image": {
        const region = fields.get(field.id)?.[0];
        if (region) values[field.id] = imageSource(firstImage(region));
        break;
      }
      case "text": {
        if (field.imageAltFor) {
          const region = fields.get(field.imageAltFor)?.[0];
          if (region) values[field.id] = textAttr(firstImage(region), "alt");
          break;
        }
        // Renderers omit empty optional text, so a missing element means the value was cleared. Splitting a field
        // with Enter copies its attributes to the new half: all halves together are the value.
        const regions = fields.get(field.id) ?? [];
        values[field.id] =
          regions.length > 1
            ? regions
                .map((region) => region.textContent.trim())
                .filter(Boolean)
                .join(" ")
            : (regions[0]?.textContent ?? "");
        break;
      }
      case "items": {
        const region = fields.get(field.id)?.[0];
        if (region) values[field.id] = readItems(region);
        break;
      }
      case "links": {
        // Renderers omit empty lists, so a missing list is an empty one.
        const region = fields.get(field.id)?.[0];
        values[field.id] = region ? readLinks(region) : [];
        break;
      }
      case "richText":
        break;
    }
  }
  return values;
}

function samePlainValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, i) => samePlainValue(item, b[i]));
  }
  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keysA = Object.keys(objA);
  if (keysA.length !== Object.keys(objB).length) return false;
  return keysA.every((key) => Object.hasOwn(objB, key) && samePlainValue(objA[key], objB[key]));
}

function sameNodeAttrs(a: PMNode, b: PMNode): boolean {
  const attrsA = a.attrs as Record<string, unknown>;
  const attrsB = b.attrs as Record<string, unknown>;
  const ignoreId = isFoundrySecret(a);
  const keysA = Object.keys(attrsA);
  if (keysA.length !== Object.keys(attrsB).length) return false;
  return keysA.every((key) => {
    if (ignoreId && key === "id") return Object.hasOwn(attrsB, key);
    return Object.hasOwn(attrsB, key) && samePlainValue(attrsA[key], attrsB[key]);
  });
}

/** Structural equality that ignores identifiers generated while parsing (Foundry secret ids). */
function sameContent(a: PMNode, b: PMNode): boolean {
  if (a.type !== b.type || a.childCount !== b.childCount || !sameMarks(a, b)) return false;
  if (a.isText) return a.text === b.text;
  if (!sameNodeAttrs(a, b)) return false;
  for (let i = 0; i < a.childCount; i++) {
    if (!sameContent(a.child(i), b.child(i))) return false;
  }
  return true;
}

function sameMarks(a: PMNode, b: PMNode): boolean {
  return a.marks.length === b.marks.length && a.marks.every((mark, i) => b.marks[i]?.eq(mark) === true);
}

/** Whether a region holds anything worth keeping: text, images or nested blocks. */
function hasContent(region: PMNode): boolean {
  if (region.textContent.trim()) return true;
  let found = false;
  region.descendants((node) => {
    if (node.type.name === "image" || isLoreframeRoot(node)) found = true;
    return !found;
  });
  return found;
}

/**
 * Rich-text fields and slots the author has changed: they hold content and differ from the same region of
 * `fresh` (the block rendered with default values). Used to confirm before a toggle removes them.
 */
export function writtenRegions(
  root: PMNode,
  fresh: PMNode,
  definition: LoreframeTemplateDefinition,
): string[] {
  const rootRegions = indexRegions(root);
  const freshRegions = indexRegions(fresh);
  const written: string[] = [];
  for (const field of definition.fields ?? []) {
    if (field.type !== "richText") continue;
    const region = rootRegions.fields.get(field.id)?.[0];
    if (!region || !hasContent(region)) continue;
    const original = freshRegions.fields.get(field.id)?.[0];
    if (!original || !sameContent(region, original)) written.push(field.id);
  }
  for (const slot of definition.slots ?? []) {
    const region = rootRegions.slots.get(slot);
    if (!region || !hasContent(region)) continue;
    const original = freshRegions.slots.get(slot);
    if (!original || !sameContent(region, original)) written.push(slot);
  }
  return written;
}

/* -------------------------------------------- */
/*  Writing                                     */
/* -------------------------------------------- */

/**
 * Property fields whose region can be taken over from `old` as it is: the edit left their value unchanged, so the
 * author's inline formatting, links and extra structure in them survive. A field split into several regions is
 * rebuilt from its joined value instead, so no half is dropped.
 */
function unchangedFields(
  fresh: PMNode,
  old: PMNode,
  oldRegions: Map<string, PMNode[]>,
  definition: LoreframeTemplateDefinition,
): Set<string> {
  const fields = definition.fields ?? [];
  const oldValues = readBlockValues(old, definition);
  const freshValues = readBlockValues(fresh, definition);
  const same = (id: string) => samePlainValue(oldValues[id], freshValues[id]);
  const kept = new Set<string>();
  for (const field of fields) {
    if (!["text", "image", "items", "links"].includes(field.type) || field.imageAltFor) continue;
    if ((oldRegions.get(field.id)?.length ?? 0) !== 1) continue;
    // An image region also carries the alt text of the fields bound to it.
    const bound = fields.filter((other) => other.imageAltFor === field.id).map((other) => other.id);
    if (same(field.id) && bound.every(same)) kept.add(field.id);
  }
  return kept;
}

/**
 * `fresh` is the block rendered with new values. Every rich-text field and slot, and every property region whose
 * value did not change, is replaced by the matching region of `old`, so the author's writing, formatting and nested
 * blocks survive property edits.
 */
function graftBlock(fresh: PMNode, old: PMNode, definition: LoreframeTemplateDefinition): PMNode {
  const oldRegions = indexRegions(old);
  const keptFields = new Set([
    ...(definition.fields ?? []).filter((f) => f.type === "richText").map((f) => f.id),
    ...unchangedFields(fresh, old, oldRegions.fields, definition),
  ]);
  const slots = new Set(definition.slots ?? []);

  const graft = (node: PMNode): PMNode => {
    const field = getHtmlAttribute(node, DATA_ATTR.field);
    const slot = getHtmlAttribute(node, DATA_ATTR.slot);
    const kept =
      (field !== undefined && keptFields.has(field) && oldRegions.fields.get(field)?.[0]) ||
      (slot !== undefined && slots.has(slot) && oldRegions.slots.get(slot));
    if (kept && node.type.validContent(kept.content)) return node.copy(kept.content);

    let content = node.content;
    node.forEach((child, _offset, index) => {
      const next = graft(child);
      if (next !== child) content = content.replaceChild(index, next);
    });
    return content === node.content ? node : node.copy(content);
  };
  return graft(fresh);
}

/** Replace a block with a freshly rendered version of itself (`freshHost` as parsed, wrapper included). */
export function rebuildBlockTransaction(
  state: EditorState,
  location: BlockLocation,
  freshHost: PMNode,
  definition: LoreframeTemplateDefinition,
  pm: StateModule,
): Transaction {
  const versionState = blockVersionState(location.root, definition);
  if (versionState !== "current") {
    throw new Error(
      `Cannot rebuild "${definition.id}" block "${location.instanceId}" with version state "${versionState}"`,
    );
  }
  const freshWrapped = isSecretWrapper(freshHost);
  const freshRoot = (freshWrapped ? freshHost.firstChild : freshHost) ?? freshHost;
  const grafted = graftBlock(freshRoot, location.root, definition);

  let host = grafted;
  // Keep the existing Foundry secret (id and revealed state) when the block already has one.
  if (location.host !== location.root)
    host = location.host.copy(location.host.content.replaceChild(0, grafted));
  else if (freshWrapped) host = freshHost.copy(freshHost.content.replaceChild(0, grafted));

  const tr = state.tr.replaceWith(location.hostPos, location.hostPos + location.host.nodeSize, host);
  // Writing the template does not own (e.g. a paragraph started with Enter after a title) would vanish with the
  // old block: it goes right below the rebuilt block instead.
  const parent = state.doc.resolve(location.hostPos).parent;
  const orphans = writingOutsideFields(location.root).flatMap((node) => fitInto(parent, node));
  if (orphans.length) tr.insert(location.hostPos + host.nodeSize, orphans);
  tr.setMeta(MOVED_OUT, orphans.length);
  // Keep working inside the edited block instead of letting the mapped selection drift into a neighbour.
  return tr.setSelection(pm.Selection.near(tr.doc.resolve(location.hostPos + 1)));
}

const MOVED_OUT = "loreframeMovedOut";

/** How many pieces of the author's writing a rebuild moved below the block. */
export function movedOutOfBlock(tr: Transaction): number {
  const value: unknown = tr.getMeta(MOVED_OUT);
  return typeof value === "number" ? value : 0;
}

/**
 * Nodes inside a block root that belong to no field or slot and were not produced by the template: renderer output
 * outside fields always carries a `loreframe*` class (checked for every built-in template in the tests).
 * Returns the outermost such nodes in document order.
 */
function writingOutsideFields(root: PMNode): PMNode[] {
  const found: PMNode[] = [];
  const visit = (node: PMNode) => {
    node.forEach((child) => {
      if (child.isText || child.isInline) return;
      const owned =
        getHtmlAttribute(child, DATA_ATTR.field) !== undefined ||
        getHtmlAttribute(child, DATA_ATTR.slot) !== undefined;
      if (owned) return;
      const templateNode = getHtmlClasses(child).some((cls) => CLASS_PATTERN.test(cls));
      if (templateNode && !isLoreframeRoot(child)) visit(child);
      else if (!templateNode && (child.textContent.trim() || hasContent(child))) found.push(child);
      else if (isLoreframeRoot(child)) found.push(child);
    });
  };
  visit(root);
  return found;
}

/** The node itself when the block's parent accepts it, otherwise its text as a paragraph. */
function fitInto(parent: PMNode, node: PMNode): PMNode[] {
  if (parent.type.contentMatch.matchType(node.type)) return [node];
  const { schema } = parent.type;
  const text = node.textContent.trim();
  return schema.nodes.paragraph && text ? [schema.nodes.paragraph.create(null, schema.text(text))] : [];
}

/** Insert a copy of the block right after it, with new instance and secret ids. */
export function duplicateBlockTransaction(
  state: EditorState,
  location: BlockLocation,
  newId: () => string,
): Transaction {
  const start = location.hostPos + location.host.nodeSize;
  const tr = state.tr.insert(start, location.host);
  tr.doc.nodesBetween(start, start + location.host.nodeSize, (node, pos) => {
    if (pos < start) return true;
    const identity = identityOf(node);
    if (identity) tr.setNodeMarkup(pos, undefined, identity.renamed(newId()));
    return true;
  });
  return tr;
}

/** Remove the block (and its secret wrapper). The document never ends up empty. */
export function deleteBlockTransaction(
  state: EditorState,
  location: BlockLocation,
  pm: StateModule,
): Transaction {
  const from = location.hostPos;
  const to = from + location.host.nodeSize;
  const tr = state.tr;
  const $from = state.doc.resolve(from);
  const paragraph = state.schema.nodes.paragraph;
  if ($from.parent.childCount === 1 && paragraph) {
    tr.replaceWith(from, to, paragraph.create());
    return tr.setSelection(pm.TextSelection.create(tr.doc, from + 1));
  }
  tr.delete(from, to);
  return tr.setSelection(pm.Selection.near(tr.doc.resolve(Math.min(from, tr.doc.content.size)), -1));
}

/** Optional sections (`show-<field>` toggles) an edit switches off although the author wrote in them. */
export function sectionsToRemove(
  definition: LoreframeTemplateDefinition,
  original: TemplateValues,
  edited: TemplateValues,
  written: readonly string[],
): string[] {
  return written.filter((id) => {
    const toggle = `show-${id}`;
    const declared = definition.fields?.some((field) => field.id === toggle && field.type === "boolean");
    return declared && original[toggle] !== false && edited[toggle] === false;
  });
}

/* -------------------------------------------- */
/*  Block lifecycle orchestration               */
/* -------------------------------------------- */

export interface BlockView {
  readonly editable: boolean;
  readonly isDestroyed?: boolean;
  readonly state: EditorState;
  dispatch(tr: Transaction): void;
  focus(): void;
}

export interface BlockSnapshot {
  definition: LoreframeTemplateDefinition;
  values: TemplateValues;
  preset: string | null;
  /** Only "current" blocks can be edited; see `blockVersionState`. */
  version: BlockVersionState;
}

export interface BlockEditInput {
  changed: TemplateValues;
  edited: TemplateValues;
  nextPreset?: string;
}

export interface BlockConfirmOptions {
  titleKey: string;
  contentKey: string;
  contentFormat?: Record<string, string>;
  confirmKey: string;
  icon: string;
}

export interface BlockUiPort {
  notifyWarn(key: string): void;
  notifyError(key: string): void;
  notifyInfo(key: string, format?: Record<string, string>): void;
  localize(key: string): string;
  confirm(options: BlockConfirmOptions): Promise<boolean>;
}

export interface BlockLifecycleDeps {
  templates: Pick<TemplateRegistry, "get">;
  renderer: Pick<TemplateRenderer, "render">;
  pm: StateModule;
  parseHtml(html: string): PMNode;
  newInstanceId(): string;
  ui: BlockUiPort;
}

export interface BlockLifecycle {
  read(doc: PMNode, instanceId: string): BlockSnapshot | null;
  prepareEdit(view: BlockView, instanceId: string): Promise<BlockSnapshot | null>;
  applyEdit(view: BlockView, instanceId: string, input: BlockEditInput): Promise<boolean>;
  duplicate(view: BlockView, instanceId: string): boolean;
  delete(view: BlockView, instanceId: string): boolean;
  deleteWithConfirmation(view: BlockView, instanceId: string): Promise<boolean>;
}

export function createBlockLifecycle(deps: BlockLifecycleDeps): BlockLifecycle {
  const { templates, renderer, pm, parseHtml, newInstanceId, ui } = deps;

  function resolveEditableLocation(view: BlockView, instanceId: string): BlockLocation | null {
    if (view.isDestroyed || !view.editable) {
      ui.notifyWarn("LOREFRAME.Error.NoEditor");
      return null;
    }
    const location = locateBlock(view.state.doc, instanceId);
    if (!location) {
      ui.notifyWarn("LOREFRAME.Error.BlockMissing");
      return null;
    }
    return location;
  }

  function snapshotOf(location: BlockLocation): BlockSnapshot | null {
    const definition = templates.get(location.templateId);
    if (!definition) return null;
    return {
      definition,
      values: readBlockValues(location.root, definition),
      preset: getHtmlAttribute(location.root, DATA_ATTR.preset) ?? null,
      version: blockVersionState(location.root, definition),
    };
  }

  const defaultRoots = new Map<string, PMNode>();

  function baselineRoot(location: BlockLocation, definition: LoreframeTemplateDefinition): PMNode | null {
    const preset = getHtmlAttribute(location.root, DATA_ATTR.preset) ?? null;
    // Templates with slots can embed nested blocks whose default instance ids derive from the parent id.
    const cacheable = !definition.slots?.length;
    const key = `${definition.id}:${definition.version}:${preset ?? ""}`;
    const cached = cacheable ? defaultRoots.get(key) : undefined;
    if (cached) return cached;
    const html = renderer.render(definition.id, {
      instanceId: cacheable ? "baseline" : location.instanceId,
      preset,
    });
    const fresh = parseHtml(html).firstChild;
    const freshRoot = fresh && isSecretWrapper(fresh) ? fresh.firstChild : fresh;
    if (cacheable && freshRoot) defaultRoots.set(key, freshRoot);
    return freshRoot ?? null;
  }

  function writtenFor(location: BlockLocation, definition: LoreframeTemplateDefinition): string[] {
    try {
      const freshRoot = baselineRoot(location, definition);
      return freshRoot ? writtenRegions(location.root, freshRoot, definition) : [];
    } catch (error) {
      // Without a reference render every written region counts, so the author is still asked.
      logger.error(`Could not compare block "${location.instanceId}" with its defaults`, error);
      return [
        ...(definition.fields ?? []).filter((f) => f.type === "richText").map((f) => f.id),
        ...(definition.slots ?? []),
      ];
    }
  }

  function containsNestedBlock(root: PMNode): boolean {
    let found = false;
    root.descendants((node) => {
      if (isLoreframeRoot(node)) found = true;
      return !found;
    });
    return found;
  }

  function formatSectionNames(definition: LoreframeTemplateDefinition, removed: readonly string[]): string {
    const fields = definition.fields ?? [];
    return removed
      .map((id) => {
        // Toggles carry the section name; slots have no field of their own.
        const label = (
          fields.find((field) => field.id === `show-${id}`) ?? fields.find((field) => field.id === id)
        )?.label;
        return escapeHtml(label ? ui.localize(label) : id);
      })
      .join(", ");
  }

  return {
    read(doc, instanceId) {
      const location = locateBlock(doc, instanceId);
      return location ? snapshotOf(location) : null;
    },

    async prepareEdit(view, instanceId) {
      const location = locateBlock(view.state.doc, instanceId);
      const initial = location ? snapshotOf(location) : null;
      if (!initial) {
        ui.notifyWarn("LOREFRAME.Error.BlockMissing");
        return null;
      }
      if (view.isDestroyed || !view.editable) {
        ui.notifyWarn("LOREFRAME.Error.NoEditor");
        return null;
      }
      // Blocks of another template version are never rebuilt: their markup would be lost (spec §46, §47).
      if (initial.version !== "current") {
        ui.notifyWarn("LOREFRAME.Error.BlockVersion");
        return null;
      }
      return initial;
    },

    async applyEdit(view, instanceId, { changed, edited, nextPreset }) {
      if (!Object.keys(changed).length && nextPreset === undefined) return true;
      let location = resolveEditableLocation(view, instanceId);
      let definition = location ? templates.get(location.templateId) : undefined;
      if (!location || !definition) {
        if (location && !definition) ui.notifyWarn("LOREFRAME.Error.BlockMissing");
        return false;
      }
      if (blockVersionState(location.root, definition) !== "current") {
        ui.notifyWarn("LOREFRAME.Error.BlockVersion");
        return false;
      }

      let currentValues = readBlockValues(location.root, definition);
      const removed = sectionsToRemove(definition, currentValues, edited, writtenFor(location, definition));
      if (removed.length) {
        const confirmed = await ui.confirm({
          titleKey: "LOREFRAME.Inspector.DropSections.Title",
          contentKey: "LOREFRAME.Inspector.DropSections.Content",
          contentFormat: { sections: formatSectionNames(definition, removed) },
          confirmKey: "LOREFRAME.Inspector.DropSections.Confirm",
          icon: "fa-solid fa-trash",
        });
        if (!confirmed) return false;
        // Re-locate after the dialog: the author may have edited or removed the block meanwhile.
        location = resolveEditableLocation(view, instanceId);
        definition = location ? templates.get(location.templateId) : undefined;
        if (!location || !definition) {
          if (location && !definition) ui.notifyWarn("LOREFRAME.Error.BlockMissing");
          return false;
        }
        if (blockVersionState(location.root, definition) !== "current") {
          ui.notifyWarn("LOREFRAME.Error.BlockVersion");
          return false;
        }
        currentValues = readBlockValues(location.root, definition);
      }

      try {
        const values = { ...currentValues, ...changed };
        const preset = nextPreset ?? getHtmlAttribute(location.root, DATA_ATTR.preset) ?? null;
        const html = renderer.render(definition.id, { instanceId, values, preset });
        const fresh = parseHtml(html).firstChild;
        if (!fresh) throw new Error("Rendered block is empty");
        const tr = rebuildBlockTransaction(view.state, location, fresh, definition, pm);
        view.dispatch(tr.scrollIntoView());
        view.focus();
        const moved = movedOutOfBlock(tr);
        if (moved) ui.notifyInfo("LOREFRAME.Inspector.MovedOut", { count: String(moved) });
        return true;
      } catch (error) {
        logger.error(`Updating block "${instanceId}" failed`, error);
        ui.notifyError("LOREFRAME.Error.UpdateFailed");
        return false;
      }
    },

    duplicate(view, instanceId) {
      const location = resolveEditableLocation(view, instanceId);
      if (!location) return false;
      view.dispatch(duplicateBlockTransaction(view.state, location, newInstanceId).scrollIntoView());
      view.focus();
      return true;
    },

    delete(view, instanceId) {
      const location = resolveEditableLocation(view, instanceId);
      if (!location) return false;
      view.dispatch(deleteBlockTransaction(view.state, location, pm).scrollIntoView());
      view.focus();
      return true;
    },

    async deleteWithConfirmation(view, instanceId) {
      const location = resolveEditableLocation(view, instanceId);
      if (!location) return false;
      const definition = templates.get(location.templateId);
      const worthAsking =
        !definition ||
        definition.type !== "block" ||
        writtenFor(location, definition).length > 0 ||
        containsNestedBlock(location.root);
      if (worthAsking) {
        const name = definition ? ui.localize(definition.name) : instanceId;
        const confirmed = await ui.confirm({
          titleKey: "LOREFRAME.Toolbar.DeleteTitle",
          contentKey: "LOREFRAME.Toolbar.DeleteContent",
          contentFormat: { name: escapeHtml(name) },
          confirmKey: "LOREFRAME.Toolbar.Delete",
          icon: "fa-solid fa-trash",
        });
        if (!confirmed) return false;
      }
      return this.delete(view, instanceId);
    },
  };
}
