import { describe, expect, it } from "vitest";
import { extractQuestsFromPages, hasLoreframeChecklist } from "../../src/dock/quest-extractor";
import { toggleChecklistItemInHtml } from "../../src/view/checklist";

const QUEST_PAGE_HTML = `
<section data-loreframe-template="checklist" data-loreframe-instance="quest-1">
  <h3 data-loreframe-field="title">Clear the Mill</h3>
  <ul data-loreframe-field="items">
    <li data-loreframe-checked="true">
      <p>Speak to @UUID[Actor.miller]{Old Miller}</p>
      <ul>
        <li><p>Collect the cellar key</p></li>
      </ul>
    </li>
    <li><p>Drive out the goblins</p></li>
  </ul>
</section>
`;

describe("quest-extractor", () => {
  it("ignores native Foundry lists and non-checklist Loreframe blocks", () => {
    expect(hasLoreframeChecklist("<p>Plain journal</p><ul><li>Not a quest</li></ul>")).toBe(false);
    expect(
      hasLoreframeChecklist(
        `<div data-loreframe-template="callout"><p data-loreframe-field="body">Hi</p></div>`,
      ),
    ).toBe(false);
    expect(hasLoreframeChecklist(QUEST_PAGE_HTML)).toBe(true);
  });

  it("respects includeSecrets for checklists hidden inside secret blocks", () => {
    const secretHtml = `<section class="secret">${QUEST_PAGE_HTML}</section>`;
    expect(hasLoreframeChecklist(secretHtml, { includeSecrets: false })).toBe(false);
    expect(hasLoreframeChecklist(secretHtml, { includeSecrets: true })).toBe(true);

    const hidden = extractQuestsFromPages(
      [{ pageId: "p1", pageName: "Overview", html: secretHtml, canEdit: false }],
      { includeSecrets: false },
    );
    expect(hidden).toEqual([]);

    const gm = extractQuestsFromPages(
      [{ pageId: "p1", pageName: "Overview", html: secretHtml, canEdit: true }],
      { includeSecrets: true },
    );
    expect(gm).toHaveLength(1);
    expect(gm[0]?.title).toBe("Clear the Mill");
  });

  it("extracts nested tasks with indices compatible with toggleChecklistItemInHtml", () => {
    const quests = extractQuestsFromPages([
      { pageId: "p1", pageName: "Mill Contract", html: QUEST_PAGE_HTML, canEdit: true },
    ]);

    expect(quests).toHaveLength(1);
    const quest = quests[0]!;
    expect(quest).toMatchObject({
      pageId: "p1",
      pageName: "Mill Contract",
      instanceId: "quest-1",
      title: "Clear the Mill",
      canEdit: true,
      done: 1,
      total: 3,
    });
    expect(quest.items).toEqual([
      {
        index: 0,
        depth: 0,
        checked: true,
        html: "Speak to @UUID[Actor.miller]{Old Miller}",
        text: "Speak to @UUID[Actor.miller]{Old Miller}",
      },
      {
        index: 1,
        depth: 1,
        checked: false,
        html: "Collect the cellar key",
        text: "Collect the cellar key",
      },
      {
        index: 2,
        depth: 0,
        checked: false,
        html: "Drive out the goblins",
        text: "Drive out the goblins",
      },
    ]);

    const updatedHtml = toggleChecklistItemInHtml(QUEST_PAGE_HTML, "quest-1", 1, true)!;
    const updated = extractQuestsFromPages([
      { pageId: "p1", pageName: "Mill Contract", html: updatedHtml, canEdit: true },
    ]);
    expect(updated[0]?.done).toBe(2);
    expect(updated[0]?.items[1]?.checked).toBe(true);
  });

  it("falls back to pageName when a checklist title is blank", () => {
    const html = `
      <section data-loreframe-template="checklist" data-loreframe-instance="q2">
        <ul data-loreframe-field="items"><li><p>Deliver parcel</p></li></ul>
      </section>
    `;
    const [quest] = extractQuestsFromPages([{ pageId: "p2", pageName: "Side Jobs", html, canEdit: false }]);
    expect(quest?.title).toBe("Side Jobs");
    expect(quest?.canEdit).toBe(false);
  });
});
