import { DATA_ATTR } from "../../constants";
import type { LoreframeTemplateDefinition, TemplateRendererFn } from "../../types";
import { labelHeading, text } from "../shared";

export const CHECKLIST_RENDERER = "checklist";

/**
 * A task list with optional nested subtasks. Checked items carry `data-loreframe-checked="true"` so ProseMirror
 * preserves state across edits and CSS dims and crosses out completed items in both edit and view modes.
 */
export const checklistRenderer: TemplateRendererFn = ({ values, localize }) => {
  const title = text(values, "title");
  return {
    tag: "div",
    classes: ["loreframe-checklist"],
    children: [
      ...(title ? [labelHeading("loreframe-checklist__title", title, "title")] : []),
      {
        tag: "ul",
        classes: ["loreframe-checklist__list"],
        field: "items",
        children: [
          {
            tag: "li",
            children: [
              { tag: "p", children: [localize("LOREFRAME.Template.Checklist.Placeholder")] },
              {
                tag: "ul",
                children: [
                  {
                    tag: "li",
                    children: [
                      { tag: "p", children: [localize("LOREFRAME.Template.Checklist.SubtaskPlaceholder")] },
                    ],
                  },
                  {
                    tag: "li",
                    attrs: { [DATA_ATTR.checked]: "true" },
                    children: [
                      {
                        tag: "p",
                        children: [localize("LOREFRAME.Template.Checklist.SubtaskDonePlaceholder")],
                      },
                    ],
                  },
                ],
              },
            ],
          },
          {
            tag: "li",
            attrs: { [DATA_ATTR.checked]: "true" },
            children: [{ tag: "p", children: [localize("LOREFRAME.Template.Checklist.DonePlaceholder")] }],
          },
        ],
      },
    ],
  };
};

export const checklistDefinition: LoreframeTemplateDefinition = {
  id: "checklist",
  version: 1,
  name: "LOREFRAME.Template.Checklist.Name",
  description: "LOREFRAME.Template.Checklist.Description",
  category: "blocks",
  type: "block",
  icon: "fa-solid fa-list-check",
  renderer: CHECKLIST_RENDERER,
  fields: [
    {
      id: "title",
      type: "text",
      label: "LOREFRAME.Field.Title",
      defaultKey: "LOREFRAME.Template.Checklist.Title",
    },
    // List items and nested subtasks live directly in ProseMirror so Enter/Tab work naturally.
    { id: "items", type: "richText", label: "LOREFRAME.Field.Items" },
  ],
  focusField: "items",
  tags: ["todo", "tasks", "subtasks", "checkbox", "objectives", "progress"],
  aliases: ["чек-лист", "чеклист", "список", "задачи", "подзадачи", "флажки"],
};
