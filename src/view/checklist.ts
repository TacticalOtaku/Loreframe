import { DATA_ATTR } from "../constants";

const CHECKLIST_TEMPLATE = "checklist";
const ITEMS_FIELD = "items";
const TOGGLE_CLASS = "loreframe-checklist__toggle";

export interface EnhanceChecklistsOptions {
  localize(key: string): string;
  /** Disable interaction (e.g. non-owners in Journal view mode). */
  readOnly?: boolean;
  /** Called after the DOM state updates. Returning false (or rejecting) reverts the toggle. */
  onToggle?(instanceId: string, itemIndex: number, checked: boolean): Promise<boolean> | boolean;
}

export interface ChecklistPageTarget {
  readonly text?: { content?: unknown };
  update?(data: Record<string, unknown>): Promise<unknown>;
  testUserPermission?(user: unknown, permission: "OWNER"): boolean;
}

const checklistQueues = new WeakMap<object, Promise<boolean>>();

/** Return true when `user` owns `page` and its text content can be updated. */
export function canEditChecklistPage(page: ChecklistPageTarget | undefined, user: unknown): boolean {
  return (
    typeof page?.text?.content === "string" &&
    typeof page?.update === "function" &&
    page.testUserPermission?.(user, "OWNER") === true
  );
}

/**
 * Serialize checklist item writes per JournalEntryPage so rapid clicks on nested tasks
 * apply against the latest saved HTML without overwriting earlier toggles.
 */
export function queueChecklistToggle(
  page: ChecklistPageTarget,
  user: unknown,
  instanceId: string,
  itemIndex: number,
  checked: boolean,
  onError?: (error: unknown) => void,
): Promise<boolean> {
  if (!canEditChecklistPage(page, user)) return Promise.resolve(false);
  const previous = checklistQueues.get(page) ?? Promise.resolve(true);
  const next = previous
    .catch(() => true)
    .then(async () => {
      const content = page.text?.content;
      if (typeof content !== "string" || typeof page.update !== "function") return false;
      const nextHtml = toggleChecklistItemInHtml(content, instanceId, itemIndex, checked);
      if (nextHtml === null) return false;
      if (nextHtml === content) return true;
      try {
        await page.update({ "text.content": nextHtml });
        return true;
      } catch (error) {
        onError?.(error);
        return false;
      }
    });
  checklistQueues.set(page, next);
  return next;
}

/**
 * Toggle a checklist item (including subtasks) inside stored Journal HTML without touching surrounding markup or
 * Foundry `@UUID[...]` links.
 */
export function toggleChecklistItemInHtml(
  html: string,
  instanceId: string,
  itemIndex: number,
  checked: boolean,
): string | null {
  if (!instanceId || itemIndex < 0) return null;
  const template = document.createElement("template");
  template.innerHTML = html;

  const block = [
    ...template.content.querySelectorAll<HTMLElement>(`[${DATA_ATTR.template}="${CHECKLIST_TEMPLATE}"]`),
  ].find((candidate) => candidate.getAttribute(DATA_ATTR.instance) === instanceId);
  if (!block) return null;

  const list = checklistListFor(block);
  const item = list ? checklistItems(list)[itemIndex] : undefined;
  if (!item) return null;

  setCheckedAttr(item, checked);
  return template.innerHTML;
}

/**
 * Attach accessible checkbox buttons to every checklist task and subtask in Journal view mode.
 * Idempotent across repeated renders.
 */
export function enhanceChecklists(root: HTMLElement, options: EnhanceChecklistsOptions): void {
  const blocks = root.querySelectorAll<HTMLElement>(`[${DATA_ATTR.template}="${CHECKLIST_TEMPLATE}"]`);
  if (!blocks.length) return;
  const label = options.localize("LOREFRAME.Checklist.Toggle");
  for (const block of blocks) {
    const list = checklistListFor(block);
    if (!list) continue;
    const instanceId = block.getAttribute(DATA_ATTR.instance) ?? "";

    checklistItems(list).forEach((item, index) => {
      item.querySelector(`:scope > .${TOGGLE_CLASS}`)?.remove();
      const checked = item.getAttribute(DATA_ATTR.checked) === "true";
      const button = buildToggleButton(label, checked, options.readOnly === true);
      if (!options.readOnly) {
        button.addEventListener("click", () => {
          if (button.disabled) return;
          const next = item.getAttribute(DATA_ATTR.checked) !== "true";
          applyCheckedState(item, button, next);
          if (!options.onToggle || !instanceId) return;

          button.disabled = true;
          Promise.resolve(options.onToggle(instanceId, index, next))
            .then(
              (ok) => {
                if (!ok) applyCheckedState(item, button, !next);
              },
              () => applyCheckedState(item, button, !next),
            )
            .finally(() => {
              button.disabled = false;
            });
        });
      }
      item.prepend(button);
    });
  }
}

function checklistListFor(block: HTMLElement): HTMLElement | null {
  return (
    [...block.querySelectorAll<HTMLElement>(`[${DATA_ATTR.field}="${ITEMS_FIELD}"]`)].find(
      (list) => list.closest(`[${DATA_ATTR.template}]`) === block,
    ) ?? null
  );
}

function checklistItems(list: HTMLElement): HTMLElement[] {
  return [...list.querySelectorAll<HTMLElement>("li")].filter(
    (item) =>
      item.parentElement?.tagName === "UL" && item.closest(`[${DATA_ATTR.field}="${ITEMS_FIELD}"]`) === list,
  );
}

function buildToggleButton(label: string, checked: boolean, readOnly: boolean): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = TOGGLE_CLASS;
  button.setAttribute("role", "checkbox");
  button.setAttribute("aria-label", label);
  button.setAttribute("aria-checked", String(checked));
  if (readOnly) {
    button.disabled = true;
    button.setAttribute("aria-disabled", "true");
  }
  return button;
}

function setCheckedAttr(item: HTMLElement, checked: boolean): void {
  if (checked) item.setAttribute(DATA_ATTR.checked, "true");
  else item.removeAttribute(DATA_ATTR.checked);
}

function applyCheckedState(item: HTMLElement, button: HTMLButtonElement, checked: boolean): void {
  setCheckedAttr(item, checked);
  button.setAttribute("aria-checked", String(checked));
}
