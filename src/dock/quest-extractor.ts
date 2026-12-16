import { DATA_ATTR } from "../constants";

const CHECKLIST_TEMPLATE = "checklist";
const ITEMS_FIELD = "items";
const TITLE_FIELD = "title";
const SECRET_SELECTOR = "section.secret";

export interface QuestObjective {
  /** Flat index matching `toggleChecklistItemInHtml` and view-mode checklist ordering. */
  index: number;
  depth: number;
  checked: boolean;
  /** Raw inline HTML of the task text (may contain `@UUID[...]` links). */
  html: string;
  text: string;
}

export interface QuestChecklist {
  pageId: string;
  pageName: string;
  instanceId: string;
  title: string;
  canEdit: boolean;
  done: number;
  total: number;
  items: QuestObjective[];
}

export interface QuestPageSource {
  pageId: string;
  pageName: string;
  html: string;
  canEdit: boolean;
}

export interface QuestExtractOptions {
  /** Whether checklists inside `<section class="secret">` are visible to this user. */
  includeSecrets?: boolean;
}

/** Fast check whether raw page HTML contains any visible Loreframe checklist block. */
export function hasLoreframeChecklist(html: string, options: QuestExtractOptions = {}): boolean {
  if (!html.includes(CHECKLIST_TEMPLATE)) return false;
  const root = parseInert(html);
  for (const block of root.querySelectorAll<HTMLElement>(`[${DATA_ATTR.template}="${CHECKLIST_TEMPLATE}"]`)) {
    if (!options.includeSecrets && block.closest(SECRET_SELECTOR)) continue;
    if (findItemsList(block)) return true;
  }
  return false;
}

/**
 * Extract all Loreframe checklist blocks across a JournalEntry's visible text pages as RPG quest cards.
 * Preserves exact item indices so toggling in the quest tracker updates the exact stored `<li>`.
 */
export function extractQuestsFromPages(
  pages: readonly QuestPageSource[],
  options: QuestExtractOptions = {},
): QuestChecklist[] {
  const quests: QuestChecklist[] = [];
  for (const page of pages) {
    if (!page.html.includes(CHECKLIST_TEMPLATE)) continue;
    const root = parseInert(page.html);
    const blocks = root.querySelectorAll<HTMLElement>(`[${DATA_ATTR.template}="${CHECKLIST_TEMPLATE}"]`);
    for (const block of blocks) {
      if (!options.includeSecrets && block.closest(SECRET_SELECTOR)) continue;
      const list = findItemsList(block);
      const instanceId = block.getAttribute(DATA_ATTR.instance) ?? "";
      if (!list || !instanceId) continue;

      const items = collectObjectives(list);
      if (!items.length) continue;

      const titleEl = findOwnField(block, TITLE_FIELD);
      const title = titleEl?.textContent.trim() || page.pageName;
      const done = items.filter((item) => item.checked).length;

      quests.push({
        pageId: page.pageId,
        pageName: page.pageName,
        instanceId,
        title,
        canEdit: page.canEdit,
        done,
        total: items.length,
        items,
      });
    }
  }
  return quests;
}

function parseInert(html: string): DocumentFragment {
  const template = document.createElement("template");
  template.innerHTML = html;
  return template.content;
}

function findOwnField(block: HTMLElement, field: string): HTMLElement | null {
  return (
    [...block.querySelectorAll<HTMLElement>(`[${DATA_ATTR.field}="${field}"]`)].find(
      (el) => el.closest(`[${DATA_ATTR.template}]`) === block,
    ) ?? null
  );
}

function findItemsList(block: HTMLElement): HTMLElement | null {
  return findOwnField(block, ITEMS_FIELD);
}

function collectObjectives(list: HTMLElement): QuestObjective[] {
  const items: QuestObjective[] = [];
  const walk = (ul: HTMLElement, depth: number): void => {
    for (const child of ul.children) {
      if (child.tagName !== "LI") continue;
      const li = child as HTMLElement;
      const { html, text } = extractItemBody(li);
      items.push({
        index: items.length,
        depth,
        checked: li.getAttribute(DATA_ATTR.checked) === "true",
        html,
        text,
      });
      for (const nested of li.children) {
        if (nested.tagName === "UL") walk(nested as HTMLElement, depth + 1);
      }
    }
  };
  walk(list, 0);
  return items;
}

function extractItemBody(li: HTMLElement): { html: string; text: string } {
  const paragraphs: string[] = [];
  const texts: string[] = [];
  for (const child of li.children) {
    if (child.tagName === "UL" || child.tagName === "OL") continue;
    if (child.tagName === "BUTTON") continue;
    const text = child.textContent?.trim() ?? "";
    if (child.tagName === "P") {
      paragraphs.push(child.innerHTML);
    } else if (text) {
      paragraphs.push(child.outerHTML);
    }
    if (text) texts.push(text);
  }
  if (!paragraphs.length && li.textContent?.trim()) {
    const raw = li.textContent.trim();
    return { html: escapeBasic(raw), text: raw };
  }
  return {
    html: paragraphs.join("<br>"),
    text: texts.join(" "),
  };
}

function escapeBasic(text: string): string {
  return text.replace(/[&<>"]/g, (c) =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : "&quot;",
  );
}
