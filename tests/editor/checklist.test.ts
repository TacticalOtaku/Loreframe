import { describe, expect, it, vi } from "vitest";
import * as pmState from "prosemirror-state";
import { EditorState, Plugin, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { DATA_ATTR } from "../../src/constants";
import { locateBlock, rebuildBlockTransaction } from "../../src/editor/block-document";
import { buildChecklistPlugin } from "../../src/editor/checklist-plugin";
import { enhanceChecklists, toggleChecklistItemInHtml } from "../../src/view/checklist";
import { testCore } from "../helpers/core";
import { parseString, serializeString } from "../helpers/schema";

const core = testCore({ localize: (key) => key.split(".").at(-1) ?? key });

function renderChecklist(instanceId = "chk1", title?: string): string {
  return core.renderer.render("checklist", {
    instanceId,
    ...(title === undefined ? {} : { values: { title } }),
  });
}

function mountEditor(html: string, editable = true): { view: EditorView; container: HTMLElement } {
  const container = document.createElement("div");
  document.body.append(container);
  const state = EditorState.create({
    doc: parseString(html),
    plugins: [buildChecklistPlugin({ Plugin, pm: pmState })],
  });
  const view = new EditorView(container, {
    state,
    editable: () => editable,
  });
  return { view, container };
}

function clickGutter(li: HTMLElement, options: { x?: number; y?: number; button?: number } = {}): MouseEvent {
  li.getBoundingClientRect = () =>
    ({ left: 100, right: 300, top: 40, bottom: 70, width: 200, height: 30 }) as DOMRect;
  const event = new MouseEvent("mousedown", {
    bubbles: true,
    cancelable: true,
    button: options.button ?? 0,
    clientX: options.x ?? 112,
    clientY: options.y ?? 52,
  });
  li.dispatchEvent(event);
  return event;
}

function placeCursorInText(view: EditorView, match: string, offset = 0): void {
  let targetPos = -1;
  view.state.doc.descendants((node, pos) => {
    if (targetPos < 0 && node.isText && node.text === match) targetPos = pos;
  });
  if (targetPos < 0) throw new Error(`Text "${match}" not found`);
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, targetPos + offset)));
}

function pressKey(
  view: EditorView,
  key: string,
  mods: { ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean } = {},
): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mods });
  view.dom.dispatchEvent(event);
  return event;
}

describe("checklist template", () => {
  it("renders title, tasks, nested subtasks, and checked state via data-loreframe-checked", () => {
    const html = renderChecklist("c1", "Session Prep");
    expect(html).toContain('data-loreframe-template="checklist"');
    expect(html).toContain("Session Prep");
    expect(html).toContain('<ul class="loreframe-checklist__list" data-loreframe-field="items">');
    expect(html).toContain(`${DATA_ATTR.checked}="true"`);

    const doc = document.createElement("template");
    doc.innerHTML = html;
    expect(doc.content.querySelectorAll("ul[data-loreframe-field='items'] li")).toHaveLength(4);
    expect(doc.content.querySelectorAll("ul[data-loreframe-field='items'] ul > li")).toHaveLength(2);
  });

  it("omits the heading when title is cleared and preserves checked tasks and subtasks on rebuild", () => {
    const state = EditorState.create({ doc: parseString(renderChecklist("c1")) });
    const location = locateBlock(state.doc, "c1")!;
    const definition = core.templates.get("checklist")!;
    const fresh = parseString(renderChecklist("c1", "")).firstChild!;
    const next = state.apply(rebuildBlockTransaction(state, location, fresh, definition, pmState));
    const html = serializeString(next.doc);
    expect(html).not.toContain("<h4");
    expect(html).toContain(`${DATA_ATTR.checked}="true"`);
  });
});

describe("checklist ProseMirror plugin", () => {
  it("toggles top-level tasks and nested subtasks when clicking their checkbox gutter", () => {
    const { view, container } = mountEditor(renderChecklist("c1"));
    const items = () => container.querySelectorAll<HTMLElement>("ul[data-loreframe-field='items'] li");

    const firstEvent = clickGutter(items()[0]!);
    expect(firstEvent.defaultPrevented).toBe(true);
    expect(items()[0]!.getAttribute(DATA_ATTR.checked)).toBe("true");
    expect(items()[1]!.hasAttribute(DATA_ATTR.checked)).toBe(false);

    clickGutter(items()[1]!);
    expect(items()[1]!.getAttribute(DATA_ATTR.checked)).toBe("true");

    clickGutter(items()[2]!);
    expect(items()[2]!.hasAttribute(DATA_ATTR.checked)).toBe(false);

    view.destroy();
    container.remove();
  });

  it("ignores clicks in the text area, non-primary buttons, and read-only views", () => {
    const { view, container } = mountEditor(renderChecklist("c1"));
    const first = container.querySelector<HTMLElement>("ul[data-loreframe-field='items'] > li")!;

    const textClick = clickGutter(first, { x: 160 });
    expect(textClick.defaultPrevented).toBe(false);
    expect(first.hasAttribute(DATA_ATTR.checked)).toBe(false);

    const rightClick = clickGutter(first, { button: 2 });
    expect(rightClick.defaultPrevented).toBe(false);
    expect(first.hasAttribute(DATA_ATTR.checked)).toBe(false);

    view.destroy();
    container.remove();

    const ro = mountEditor(renderChecklist("c2"), false);
    const roFirst = ro.container.querySelector<HTMLElement>("ul[data-loreframe-field='items'] > li")!;
    clickGutter(roFirst);
    expect(roFirst.hasAttribute(DATA_ATTR.checked)).toBe(false);
    ro.view.destroy();
    ro.container.remove();
  });

  it("toggles the current task or subtask on Ctrl/Cmd+Enter without affecting plain Enter on text", () => {
    const { view, container } = mountEditor(renderChecklist("c1"));
    placeCursorInText(view, "SubtaskPlaceholder", 1);

    const modEnter = pressKey(view, "Enter", { ctrlKey: true });
    expect(modEnter.defaultPrevented).toBe(true);
    expect(
      container.querySelectorAll("ul[data-loreframe-field='items'] li")[1]!.getAttribute(DATA_ATTR.checked),
    ).toBe("true");

    // Toggle back to unchecked, then verify plain Enter on an unchecked item is left to ProseMirror.
    pressKey(view, "Enter", { ctrlKey: true });
    expect(
      container.querySelectorAll("ul[data-loreframe-field='items'] li")[1]!.hasAttribute(DATA_ATTR.checked),
    ).toBe(false);

    const plainEnter = pressKey(view, "Enter");
    expect(plainEnter.defaultPrevented).toBe(false);

    view.destroy();
    container.remove();
  });

  it("indents and promotes tasks with Tab and Shift+Tab while keeping siblings ordered", () => {
    const html = `
      <div class="loreframe-block loreframe-checklist" data-loreframe-template="checklist" data-loreframe-version="1" data-loreframe-instance="c1">
        <ul class="loreframe-checklist__list" data-loreframe-field="items">
          <li><p>First</p></li>
          <li><p>Second</p></li>
          <li><p>Third</p></li>
        </ul>
      </div>`;
    const { view, container } = mountEditor(html);

    // Indent "Second" into a subtask of "First".
    placeCursorInText(view, "Second", 2);
    expect(pressKey(view, "Tab").defaultPrevented).toBe(true);
    expect(container.querySelectorAll("ul[data-loreframe-field='items'] > li")).toHaveLength(2);
    expect(container.querySelectorAll("ul[data-loreframe-field='items'] > li > ul > li")).toHaveLength(1);

    // Indent "Third" into the same nested subtask list under "First".
    placeCursorInText(view, "Third", 1);
    pressKey(view, "Tab");
    expect(container.querySelectorAll("ul[data-loreframe-field='items'] > li > ul > li")).toHaveLength(2);

    // Promote "Second" back to top level; "Third" stays nested under "Second".
    placeCursorInText(view, "Second", 2);
    expect(pressKey(view, "Tab", { shiftKey: true }).defaultPrevented).toBe(true);
    const topItems = container.querySelectorAll("ul[data-loreframe-field='items'] > li");
    expect(topItems).toHaveLength(2);
    expect(topItems[1]!.querySelector(":scope > p")?.textContent).toBe("Second");
    expect(topItems[1]!.querySelector(":scope > ul > li > p")?.textContent).toBe("Third");

    view.destroy();
    container.remove();
  });

  it("handles Notion-like Enter and Backspace ergonomics inside subtasks and trailing empty tasks", () => {
    const html = `
      <div class="loreframe-block loreframe-checklist" data-loreframe-template="checklist" data-loreframe-version="1" data-loreframe-instance="c1">
        <ul class="loreframe-checklist__list" data-loreframe-field="items">
          <li data-loreframe-checked="true">
            <p>Parent</p>
            <ul>
              <li><p>Sub</p></li>
              <li><p></p></li>
            </ul>
          </li>
          <li><p></p></li>
        </ul>
      </div>`;
    const { view, container } = mountEditor(html);

    // Backspace at offset 0 of non-empty subtask "Sub" promotes it to top level.
    placeCursorInText(view, "Sub", 0);
    expect(pressKey(view, "Backspace").defaultPrevented).toBe(true);
    expect(container.querySelectorAll("ul[data-loreframe-field='items'] > li")).toHaveLength(3);

    // Enter at offset 0 of checked "Parent" inserts an unchecked task above without unchecking "Parent".
    placeCursorInText(view, "Parent", 0);
    expect(pressKey(view, "Enter").defaultPrevented).toBe(true);
    const topAfterInsert = container.querySelectorAll("ul[data-loreframe-field='items'] > li");
    expect(topAfterInsert[0]!.hasAttribute(DATA_ATTR.checked)).toBe(false);
    expect(topAfterInsert[1]!.getAttribute(DATA_ATTR.checked)).toBe("true");

    // Enter at the end of checked "Parent" splits into a new unchecked task below while keeping "Parent" checked.
    placeCursorInText(view, "Parent", "Parent".length);
    expect(pressKey(view, "Enter").defaultPrevented).toBe(true);
    const topAfterSplit = container.querySelectorAll("ul[data-loreframe-field='items'] > li");
    expect(topAfterSplit[1]!.getAttribute(DATA_ATTR.checked)).toBe("true");
    expect(topAfterSplit[2]!.hasAttribute(DATA_ATTR.checked)).toBe(false);

    // Enter on the trailing empty top-level item exits the checklist into a paragraph after the block.
    const trailingPara = topAfterInsert[topAfterInsert.length - 1]!.querySelector("p")!;
    const trailingPos = view.posAtDOM(trailingPara, 0);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, trailingPos)));
    expect(pressKey(view, "Enter").defaultPrevented).toBe(true);
    expect(view.state.doc.childCount).toBe(2);
    expect(view.state.doc.child(1).type.name).toBe("paragraph");

    view.destroy();
    container.remove();
  });

  it("reorders tasks with Alt+ArrowUp and Alt+ArrowDown", () => {
    const html = `
      <div class="loreframe-block loreframe-checklist" data-loreframe-template="checklist" data-loreframe-version="1" data-loreframe-instance="c1">
        <ul class="loreframe-checklist__list" data-loreframe-field="items">
          <li><p>Alpha</p></li>
          <li><p>Beta</p></li>
        </ul>
      </div>`;
    const { view, container } = mountEditor(html);

    placeCursorInText(view, "Beta", 1);
    expect(pressKey(view, "ArrowUp", { altKey: true }).defaultPrevented).toBe(true);
    expect(
      [...container.querySelectorAll("ul[data-loreframe-field='items'] > li > p")].map((p) => p.textContent),
    ).toEqual(["Beta", "Alpha"]);

    expect(pressKey(view, "ArrowDown", { altKey: true }).defaultPrevented).toBe(true);
    expect(
      [...container.querySelectorAll("ul[data-loreframe-field='items'] > li > p")].map((p) => p.textContent),
    ).toEqual(["Alpha", "Beta"]);

    view.destroy();
    container.remove();
  });
});

describe("checklist view mode", () => {
  it("adds accessible toggle buttons to tasks and subtasks idempotently and calls onToggle", async () => {
    const root = document.createElement("div");
    root.innerHTML = renderChecklist("c1");
    const onToggle = vi.fn().mockResolvedValue(true);
    const localize = (key: string) => `‹${key.split(".").at(-1)}›`;

    enhanceChecklists(root, { localize, onToggle });
    enhanceChecklists(root, { localize, onToggle });

    const buttons = [...root.querySelectorAll<HTMLButtonElement>(".loreframe-checklist__toggle")];
    expect(buttons).toHaveLength(4);
    expect(buttons.map((b) => b.getAttribute("aria-checked"))).toEqual(["false", "false", "true", "true"]);
    expect(buttons[0]!.getAttribute("aria-label")).toBe("‹Toggle›");

    buttons[1]!.click();
    await Promise.resolve();

    expect(onToggle).toHaveBeenCalledWith("c1", 1, true);
    expect(buttons[1]!.getAttribute("aria-checked")).toBe("true");
    expect(buttons[1]!.closest("li")?.getAttribute(DATA_ATTR.checked)).toBe("true");
  });

  it("disables toggles in readOnly view mode", () => {
    const root = document.createElement("div");
    root.innerHTML = renderChecklist("c1");
    const onToggle = vi.fn();
    enhanceChecklists(root, { localize: (key) => key, readOnly: true, onToggle });

    const buttons = [...root.querySelectorAll<HTMLButtonElement>(".loreframe-checklist__toggle")];
    expect(buttons.every((b) => b.disabled && b.getAttribute("aria-disabled") === "true")).toBe(true);
    buttons[0]!.click();
    expect(onToggle).not.toHaveBeenCalled();
    expect(buttons[0]!.getAttribute("aria-checked")).toBe("false");
  });

  it("reverts DOM state if onToggle rejects or returns false", async () => {
    const root = document.createElement("div");
    root.innerHTML = renderChecklist("c1");
    enhanceChecklists(root, {
      localize: (key) => key,
      onToggle: vi.fn().mockResolvedValue(false),
    });

    const button = root.querySelector<HTMLButtonElement>(".loreframe-checklist__toggle")!;
    button.click();
    await vi.waitFor(() => {
      expect(button.disabled).toBe(false);
    });

    expect(button.getAttribute("aria-checked")).toBe("false");
    expect(button.closest("li")?.hasAttribute(DATA_ATTR.checked)).toBe(false);
  });

  it("updates the targeted task or subtask in stored HTML while preserving Foundry links", () => {
    const raw = `
      <div data-loreframe-template="checklist" data-loreframe-instance="c1">
        <ul data-loreframe-field="items">
          <li>
            <p>@UUID[Actor.abc]{Guard} report</p>
            <ul>
              <li><p>Subtask A</p></li>
              <li data-loreframe-checked="true"><p>Subtask B</p></li>
            </ul>
          </li>
          <li><p>Top B</p></li>
        </ul>
      </div>
      <div data-loreframe-template="checklist" data-loreframe-instance="c2">
        <ul data-loreframe-field="items">
          <li><p>Other</p></li>
        </ul>
      </div>`;

    const checkedSubtask = toggleChecklistItemInHtml(raw, "c1", 1, true);
    expect(checkedSubtask).not.toBeNull();
    expect(checkedSubtask).toContain("@UUID[Actor.abc]{Guard} report");

    const doc = document.createElement("template");
    doc.innerHTML = checkedSubtask!;
    const c1Items = doc.content.querySelectorAll('[data-loreframe-instance="c1"] li');
    const c2Items = doc.content.querySelectorAll('[data-loreframe-instance="c2"] li');
    expect(c1Items[0]!.hasAttribute(DATA_ATTR.checked)).toBe(false);
    expect(c1Items[1]!.getAttribute(DATA_ATTR.checked)).toBe("true");
    expect(c2Items[0]!.hasAttribute(DATA_ATTR.checked)).toBe(false);

    const uncheckedSubtask = toggleChecklistItemInHtml(checkedSubtask!, "c1", 2, false);
    doc.innerHTML = uncheckedSubtask!;
    expect(
      doc.content.querySelectorAll('[data-loreframe-instance="c1"] li')[2]!.hasAttribute(DATA_ATTR.checked),
    ).toBe(false);
  });
});
