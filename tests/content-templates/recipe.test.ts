import { describe, expect, it } from "vitest";
import * as pmState from "prosemirror-state";
import { EditorState } from "prosemirror-state";
import {
  locateBlock,
  readBlockValues,
  rebuildBlockTransaction,
  writtenRegions,
} from "../../src/editor/block-document";
import type { TemplateValues } from "../../src/types";
import { testCore } from "../helpers/core";
import { parseString, serializeString } from "../helpers/schema";

const core = testCore();
const def = () => core.templates.get("recipe")!;

function dom(html: string): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = html;
  return host;
}

const field = (root: ParentNode, name: string) => root.querySelector(`[data-loreframe-field="${name}"]`);

describe("Recipe template", () => {
  it("registers in the campaign category with editorial, minimal and arcane presets", () => {
    expect(def()).toMatchObject({
      id: "recipe",
      category: "campaign",
      type: "page",
      focusField: "title",
      presets: ["editorial", "minimal", "arcane"],
    });
  });

  it("renders header, components with links, checks, notes, GM secret and final result", () => {
    const html = core.renderer.render("recipe", { instanceId: "r1" });
    const root = dom(html).firstElementChild!;
    expect(root.tagName).toBe("ARTICLE");
    expect(root.classList).toContain("loreframe-recipe");
    expect(root.classList).toContain("loreframe-recipe--image-left");
    expect(root.classList).toContain("loreframe-recipe--density-comfortable");
    for (const id of [
      "image",
      "label",
      "title",
      "description",
      "ingredients",
      "requirements",
      "checks",
      "notes",
      "secrets",
      "result",
    ]) {
      expect(field(root, id), id).not.toBeNull();
    }
    expect(field(root, "title")!.tagName).toBe("H2");
    expect(field(root, "secrets")!.querySelector("section.secret")).not.toBeNull();
    expect(root.querySelectorAll("section:not(.secret)")).toHaveLength(0);
  });

  it("omits cleared label and ingredients, and hides components when both are empty", () => {
    const noLabel = dom(
      core.renderer.render("recipe", { instanceId: "r1", values: { label: "", ingredients: [] } }),
    );
    expect(field(noLabel, "label")).toBeNull();
    expect(field(noLabel, "ingredients")).toBeNull();
    expect(noLabel.querySelector(".loreframe-recipe__section--components")).not.toBeNull();

    const noComponents = dom(
      core.renderer.render("recipe", {
        instanceId: "r2",
        values: { ingredients: [], "show-requirements": false },
      }),
    );
    expect(noComponents.querySelector(".loreframe-recipe__section--components")).toBeNull();
  });

  it("preserves rich text, links and inline images across inspector rebuilds", () => {
    const initialValues: TemplateValues = {
      label: "Alchemy",
      title: "Elixir of Clarity",
      ingredients: [{ uuid: "Item.herb1", label: "Moonpetal", note: "2x" }],
    };
    const initial = core.renderer.render("recipe", {
      instanceId: "r1",
      preset: "editorial",
      values: initialValues,
    });
    let state = EditorState.create({ doc: parseString(initial) });
    const editedHtml = serializeString(state.doc)
      .replace("<p>Requirements</p>", '<p>Silver alembic</p><img src="icons/alembic.webp" alt="Alembic">')
      .replace("<p>Result</p>", "<p>@UUID[Item.elix1]{Elixir of Clarity}</p>");
    state = EditorState.create({ doc: parseString(editedHtml) });

    const location = locateBlock(state.doc, "r1")!;
    const current = readBlockValues(location.root, def());
    expect(current.ingredients).toEqual([{ uuid: "Item.herb1", label: "Moonpetal", note: "2x" }]);

    const updated = {
      ...current,
      "image-position": "right",
      density: "compact",
    };
    const freshHtml = core.renderer.render("recipe", {
      instanceId: "r1",
      preset: "arcane",
      values: updated,
    });
    const next = state.apply(
      rebuildBlockTransaction(state, location, parseString(freshHtml).firstChild!, def(), pmState),
    );
    const out = serializeString(next.doc);
    expect(out).toContain("loreframe-recipe--image-right");
    expect(out).toContain("loreframe-recipe--density-compact");
    expect(out).toContain("loreframe-preset--arcane");
    expect(out).toContain("icons/alembic.webp");
    expect(out).toContain("@UUID[Item.elix1]{Elixir of Clarity}");
    expect(out).toContain("@UUID[Item.herb1]{Moonpetal}");

    const baseline = parseString(core.renderer.render("recipe", { instanceId: "r1" })).firstChild!;
    expect(writtenRegions(locateBlock(next.doc, "r1")!.root, baseline, def())).toEqual(
      expect.arrayContaining(["requirements", "result"]),
    );
  });
});
