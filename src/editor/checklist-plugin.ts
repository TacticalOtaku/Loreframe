import type { Node as PMNode, ResolvedPos } from "prosemirror-model";
import type { EditorState, Plugin as PMPlugin, Transaction } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { DATA_ATTR } from "../constants";
import type { StateModule } from "./insert";
import {
  getHtmlAttribute,
  isLoreframeRoot,
  isSecretWrapper,
  withHtmlAttribute,
  withoutHtmlAttribute,
} from "./node-attrs";

export interface ChecklistPluginDeps {
  /** Foundry: `ProseMirror.state.Plugin`. */
  Plugin: typeof PMPlugin;
  pm: StateModule;
}

const CHECKLIST_TEMPLATE = "checklist";
const ITEMS_FIELD = "items";
const DEFAULT_GUTTER_PX = 28;
const MIN_HIT_HEIGHT_PX = 36;

interface ChecklistContext {
  rootDepth: number;
  itemsListDepth: number;
  listDepth: number;
  itemDepth: number;
  itemPos: number;
  item: PMNode;
  isRootList: boolean;
}

/**
 * Notion-like editing mechanics for Loreframe `checklist` blocks:
 * - Click left checkbox gutter or press Ctrl/Cmd+Enter to toggle any task or subtask.
 * - Tab / Shift+Tab to indent into subtasks or promote back up.
 * - Enter on an empty subtask promotes it; Enter on a trailing empty task exits the checklist block;
 *   Enter at offset 0 of a checked task inserts an unchecked task above without unchecking the original.
 * - Backspace at offset 0 of a subtask promotes it; at the start of the sole/first task keeps the list intact.
 * - Alt+ArrowUp / Alt+ArrowDown to move a task (with its subtasks) up or down.
 */
export function buildChecklistPlugin({ Plugin, pm }: ChecklistPluginDeps): PMPlugin {
  return new Plugin({
    props: {
      handleDOMEvents: {
        mousedown(view, event) {
          if (!view.editable || event.button !== 0) return false;
          const ctx = checklistFromPointer(view, event);
          if (!ctx) return false;
          event.preventDefault();
          toggleChecklistItem(view, ctx.itemPos, ctx.item);
          return true;
        },
      },
      handleKeyDown(view, event) {
        if (!view.editable) return false;
        const tr = handleChecklistKey(view.state, event, pm);
        if (!tr) return false;
        event.preventDefault();
        view.dispatch(tr.scrollIntoView());
        return true;
      },
    },
  });
}

function handleChecklistKey(state: EditorState, event: KeyboardEvent, pm: StateModule): Transaction | null {
  const ctx = checklistAtSelection(state);
  if (!ctx) return null;

  if (event.key === "Enter") {
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey) {
      return toggleTransaction(state, ctx.itemPos, ctx.item);
    }
    if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
      return enterTransaction(state, ctx, pm);
    }
    return null;
  }

  if (event.key === "Tab" && !event.ctrlKey && !event.metaKey && !event.altKey) {
    return event.shiftKey ? outdentTransaction(state, ctx, pm) : indentTransaction(state, ctx, pm);
  }

  if (event.key === "Backspace" && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
    return backspaceTransaction(state, ctx, pm);
  }

  if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
    if (event.key === "ArrowUp") return moveTransaction(state, ctx, -1, pm);
    if (event.key === "ArrowDown") return moveTransaction(state, ctx, 1, pm);
  }

  return null;
}

function toggleTransaction(state: EditorState, pos: number, node: PMNode): Transaction {
  const checked = getHtmlAttribute(node, DATA_ATTR.checked) === "true";
  const attrs = checked
    ? withoutHtmlAttribute(node, DATA_ATTR.checked)
    : withHtmlAttribute(node, DATA_ATTR.checked, "true");
  return state.tr.setNodeMarkup(pos, undefined, attrs);
}

function toggleChecklistItem(view: EditorView, pos: number, node: PMNode): void {
  view.dispatch(toggleTransaction(view.state, pos, node));
}

function indentTransaction(state: EditorState, ctx: ChecklistContext, pm: StateModule): Transaction {
  const { $from, $to } = state.selection;
  const listNode = $from.node(ctx.listDepth);
  const index = $from.index(ctx.listDepth);
  if (index === 0) return state.tr;

  const prevItem = listNode.child(index - 1);
  const prevPos = ctx.itemPos - prevItem.nodeSize;
  const anchorOffset = $from.pos - ctx.itemPos;
  const headOffset = $to.pos - ctx.itemPos;

  const last = prevItem.lastChild;
  const bulletListType = listNode.type;
  const newPrev =
    last?.type === bulletListType
      ? prevItem.copy(
          prevItem.content.replaceChild(prevItem.childCount - 1, last.copy(last.content.addToEnd(ctx.item))),
        )
      : prevItem.copy(prevItem.content.addToEnd(bulletListType.create(null, ctx.item)));

  const tr = state.tr.replaceWith(prevPos, ctx.itemPos + ctx.item.nodeSize, newPrev);
  const newItemPos = prevPos + newPrev.nodeSize - 2 - ctx.item.nodeSize;
  return tr.setSelection(pm.TextSelection.create(tr.doc, newItemPos + anchorOffset, newItemPos + headOffset));
}

function outdentTransaction(state: EditorState, ctx: ChecklistContext, pm: StateModule): Transaction {
  if (ctx.isRootList) return state.tr;

  const { $from, $to } = state.selection;
  const listNode = $from.node(ctx.listDepth);
  const itemIndex = $from.index(ctx.listDepth);
  const parentDepth = ctx.listDepth - 1;
  const parentItem = $from.node(parentDepth);
  const parentPos = $from.before(parentDepth);
  const listIndexInParent = $from.index(parentDepth);
  if (listIndexInParent !== parentItem.childCount - 1) return state.tr;

  const anchorOffset = $from.pos - ctx.itemPos;
  const headOffset = $to.pos - ctx.itemPos;

  const before = Array.from({ length: itemIndex }, (_, i) => listNode.child(i));
  const after = Array.from({ length: listNode.childCount - itemIndex - 1 }, (_, i) =>
    listNode.child(itemIndex + 1 + i),
  );

  const newParent = before.length
    ? parentItem.copy(
        parentItem.content.replaceChild(
          listIndexInParent,
          listNode.copy(listNode.type.create(null, before).content),
        ),
      )
    : parentItem.copy(parentItem.content.cut(0, parentItem.content.size - listNode.nodeSize));

  const newItem = appendSubtasks(ctx.item, listNode.type, after);
  const tr = state.tr.replaceWith(parentPos, parentPos + parentItem.nodeSize, [newParent, newItem]);
  const newItemPos = parentPos + newParent.nodeSize;
  return tr.setSelection(pm.TextSelection.create(tr.doc, newItemPos + anchorOffset, newItemPos + headOffset));
}

function appendSubtasks(item: PMNode, listType: PMNode["type"], subtasks: PMNode[]): PMNode {
  if (!subtasks.length) return item;
  const last = item.lastChild;
  if (last?.type === listType) {
    return item.copy(
      item.content.replaceChild(
        item.childCount - 1,
        last.copy(last.content.append(listType.create(null, subtasks).content)),
      ),
    );
  }
  return item.copy(item.content.addToEnd(listType.create(null, subtasks)));
}

function enterTransaction(state: EditorState, ctx: ChecklistContext, pm: StateModule): Transaction | null {
  const { $from, empty } = state.selection;
  if (!empty) return null;

  const firstPara = ctx.item.firstChild;
  if (!firstPara || $from.parent !== firstPara) return null;

  // Empty item (no subtasks): promote a subtask, exit at the end of the block, or keep the checklist intact.
  if (firstPara.content.size === 0 && ctx.item.childCount === 1) {
    if (!ctx.isRootList) return outdentTransaction(state, ctx, pm);

    const rootList = $from.node(ctx.listDepth);
    const index = $from.index(ctx.listDepth);
    if (rootList.childCount > 1 && index === rootList.childCount - 1) {
      return exitChecklistTransaction(state, ctx, pm);
    }
    if (rootList.childCount === 1) return state.tr;

    const freshItem = ctx.item.type.create(null, firstPara.type.create());
    const insertPos = ctx.itemPos + ctx.item.nodeSize;
    const tr = state.tr.insert(insertPos, freshItem);
    return tr.setSelection(pm.TextSelection.create(tr.doc, insertPos + 2));
  }

  // Offset > 0 inside a checked task: split without carrying `data-loreframe-checked` onto the new task.
  if (getHtmlAttribute(ctx.item, DATA_ATTR.checked) === "true") {
    if ($from.parentOffset === 0) {
      const freshItem = ctx.item.type.create(null, firstPara.type.create());
      const tr = state.tr.insert(ctx.itemPos, freshItem);
      return tr.setSelection(pm.TextSelection.create(tr.doc, ctx.itemPos + freshItem.nodeSize + 2));
    }
    const unchecked = withoutHtmlAttribute(ctx.item, DATA_ATTR.checked);
    const typesAfter = [{ type: ctx.item.type, attrs: unchecked }, { type: firstPara.type }];
    const tr = state.tr.split($from.pos, 2, typesAfter);
    const nextPos = tr.mapping.map($from.pos, 1);
    return tr.setSelection(pm.TextSelection.near(tr.doc.resolve(nextPos)));
  }

  return null;
}

function exitChecklistTransaction(
  state: EditorState,
  ctx: ChecklistContext,
  pm: StateModule,
): Transaction | null {
  const { $from } = state.selection;
  const wrapped = ctx.rootDepth > 1 && isSecretWrapper($from.node(ctx.rootDepth - 1));
  const hostDepth = wrapped ? ctx.rootDepth - 1 : ctx.rootDepth;
  const container = $from.node(hostDepth - 1);
  const paragraphType = state.schema.nodes.paragraph;
  if (!paragraphType || !container.type.contentMatch.matchType(paragraphType)) return null;

  const hostEnd = $from.after(hostDepth);
  const tr = state.tr.delete(ctx.itemPos, ctx.itemPos + ctx.item.nodeSize);
  const afterHost = tr.mapping.map(hostEnd);
  tr.insert(afterHost, paragraphType.create());
  return tr.setSelection(pm.TextSelection.create(tr.doc, afterHost + 1));
}

function backspaceTransaction(
  state: EditorState,
  ctx: ChecklistContext,
  pm: StateModule,
): Transaction | null {
  const { $from, empty } = state.selection;
  if (!empty || $from.parentOffset !== 0 || $from.parent !== ctx.item.firstChild) return null;

  if (!ctx.isRootList) return outdentTransaction(state, ctx, pm);
  // Prevent ProseMirror from lifting the first task out of ul[data-loreframe-field="items"].
  return $from.index(ctx.listDepth) === 0 ? state.tr : null;
}

function moveTransaction(
  state: EditorState,
  ctx: ChecklistContext,
  delta: -1 | 1,
  pm: StateModule,
): Transaction {
  const { $from, $to } = state.selection;
  const listNode = $from.node(ctx.listDepth);
  const index = $from.index(ctx.listDepth);
  const target = index + delta;
  if (target < 0 || target >= listNode.childCount) return state.tr;

  const sibling = listNode.child(target);
  const anchorOffset = $from.pos - ctx.itemPos;
  const headOffset = $to.pos - ctx.itemPos;

  if (delta === -1) {
    const siblingPos = ctx.itemPos - sibling.nodeSize;
    const tr = state.tr.replaceWith(siblingPos, ctx.itemPos + ctx.item.nodeSize, [ctx.item, sibling]);
    return tr.setSelection(
      pm.TextSelection.create(tr.doc, siblingPos + anchorOffset, siblingPos + headOffset),
    );
  }

  const siblingEnd = ctx.itemPos + ctx.item.nodeSize + sibling.nodeSize;
  const tr = state.tr.replaceWith(ctx.itemPos, siblingEnd, [sibling, ctx.item]);
  const newItemPos = ctx.itemPos + sibling.nodeSize;
  return tr.setSelection(pm.TextSelection.create(tr.doc, newItemPos + anchorOffset, newItemPos + headOffset));
}

function checklistAtSelection(state: EditorState): ChecklistContext | null {
  const { $from, $to } = state.selection;
  const ctx = checklistContextAt($from);
  if (!ctx) return null;
  return $to.pos <= $from.after(ctx.itemDepth) ? ctx : null;
}

function checklistContextAt($pos: ResolvedPos): ChecklistContext | null {
  let itemDepth = -1;
  let itemsListDepth = -1;
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth);
    if (itemDepth < 0 && node.type.name === "list_item") {
      if ($pos.node(depth - 1).type.name !== "bullet_list") return null;
      itemDepth = depth;
    }
    if (itemDepth > 0 && itemsListDepth < 0 && getHtmlAttribute(node, DATA_ATTR.field) === ITEMS_FIELD) {
      itemsListDepth = depth;
    }
    if (isLoreframeRoot(node)) {
      if (
        itemDepth < 0 ||
        itemsListDepth < 0 ||
        getHtmlAttribute(node, DATA_ATTR.template) !== CHECKLIST_TEMPLATE
      ) {
        return null;
      }
      const listDepth = itemDepth - 1;
      return {
        rootDepth: depth,
        itemsListDepth,
        listDepth,
        itemDepth,
        itemPos: $pos.before(itemDepth),
        item: $pos.node(itemDepth),
        isRootList: listDepth === itemsListDepth,
      };
    }
  }
  return null;
}

function checklistFromPointer(view: EditorView, event: MouseEvent): ChecklistContext | null {
  const target = event.target;
  if (!(target instanceof Element)) return null;
  const li = target.closest("li");
  if (!li || !view.dom.contains(li) || li.parentElement?.tagName !== "UL") return null;

  const list = li.closest(`ul[${DATA_ATTR.field}="${ITEMS_FIELD}"]`);
  const block = list?.closest(`[${DATA_ATTR.template}]`);
  if (block?.getAttribute(DATA_ATTR.template) !== CHECKLIST_TEMPLATE) return null;

  if (!isWithinCheckboxGutter(li, event)) return null;

  const domPos = view.posAtDOM(li, 0);
  return checklistContextAt(view.state.doc.resolve(domPos));
}

function isWithinCheckboxGutter(li: HTMLElement, event: MouseEvent): boolean {
  const rect = li.getBoundingClientRect();
  const style = getComputedStyle(li);
  const rtl = style.direction === "rtl";
  const gutter = parseFloat(rtl ? style.paddingRight : style.paddingLeft) || DEFAULT_GUTTER_PX;
  const offsetX = rtl ? rect.right - event.clientX : event.clientX - rect.left;
  if (offsetX < 0 || offsetX > gutter) return false;

  const maxY =
    rect.height > 0
      ? Math.min(rect.bottom, rect.top + Math.max(gutter * 1.4, MIN_HIT_HEIGHT_PX))
      : rect.bottom;
  return event.clientY >= rect.top && event.clientY <= maxY;
}
