import type {
  LinkItem,
  LoreframeTemplateDefinition,
  LoreframeTemplateField,
  RenderContext,
  TemplateRendererFn,
  TemplateValues,
  TreeElement,
} from "../../types";
import { imageField, labelHeading, linkList, paragraphs, secretRegion, selectOption, text } from "../shared";

export const RECIPE_RENDERER = "recipe";
export const RECIPE_IMAGE_POSITIONS = ["left", "right", "top"];
export const RECIPE_DENSITIES = ["comfortable", "compact"];
const RECIPE_PRESETS = ["editorial", "minimal", "arcane"];

type Localize = RenderContext["localize"];

const pascal = (id: string) => id.replace(/(^|-)([a-z])/g, (_m, _dash, char: string) => char.toUpperCase());
const labelKey = (id: string) => `LOREFRAME.Recipe.${pascal(id)}.Label`;
const placeholderKey = (id: string) => `LOREFRAME.Recipe.${pascal(id)}.Placeholder`;
const shown = (values: TemplateValues, id: string) => values[`show-${id}`] !== false;

const label = (id: string, localize: Localize) =>
  labelHeading("loreframe-recipe__label", localize(labelKey(id)));

function section(id: string, children: TreeElement[]): TreeElement {
  return {
    tag: "div",
    classes: ["loreframe-recipe__section", `loreframe-recipe__section--${id}`],
    children,
  };
}

function richSection(values: TemplateValues, id: string, localize: Localize): TreeElement {
  return section(id, [
    label(id, localize),
    { tag: "div", classes: ["loreframe-recipe__text"], field: id, children: paragraphs(text(values, id)) },
  ]);
}

function ingredientItems(values: TemplateValues, localize: Localize): readonly LinkItem[] {
  const value = values.ingredients;
  if (Array.isArray(value)) return value as readonly LinkItem[];
  return [
    {
      uuid: "",
      label: localize(placeholderKey("ingredients")),
      note: localize("LOREFRAME.Recipe.Ingredients.Note"),
    },
  ];
}

function header(values: TemplateValues): TreeElement {
  const categoryLabel = text(values, "label");
  return {
    tag: "header",
    classes: ["loreframe-recipe__header"],
    children: [
      imageField("loreframe-recipe__image", text(values, "image"), text(values, "alt")),
      {
        tag: "div",
        classes: ["loreframe-recipe__head"],
        children: [
          {
            tag: "div",
            classes: ["loreframe-recipe__titlebar"],
            children: [
              ...(categoryLabel
                ? [
                    {
                      tag: "p",
                      classes: ["loreframe-recipe__tag"],
                      field: "label",
                      children: [categoryLabel],
                    },
                  ]
                : []),
              {
                tag: "h2",
                classes: ["loreframe-recipe__title", "loreframe-preset__name"],
                field: "title",
                children: [text(values, "title")],
              },
            ],
          },
          {
            tag: "div",
            classes: ["loreframe-recipe__description"],
            field: "description",
            children: paragraphs(text(values, "description")),
          },
        ],
      },
    ],
  };
}

function componentsSection(values: TemplateValues, localize: Localize): TreeElement[] {
  const items = ingredientItems(values, localize);
  const hasRequirements = shown(values, "requirements");
  if (!items.length && !hasRequirements) return [];
  return [
    section("components", [
      label("components", localize),
      ...(items.length ? [linkList("ingredients", items)] : []),
      ...(hasRequirements
        ? [
            {
              tag: "div",
              classes: ["loreframe-recipe__requirements", "loreframe-recipe__text"],
              field: "requirements",
              children: paragraphs(text(values, "requirements")),
            },
          ]
        : []),
    ]),
  ];
}

/** Crafting recipe dossier (issue #16): header with image + description, requirements/links, checks, notes, result. */
export const recipeRenderer: TemplateRendererFn = ({ values, localize }) => ({
  tag: "article",
  classes: [
    "loreframe-recipe",
    `loreframe-recipe--image-${selectOption(values, "image-position", RECIPE_IMAGE_POSITIONS)}`,
    `loreframe-recipe--density-${selectOption(values, "density", RECIPE_DENSITIES)}`,
  ],
  children: [
    header(values),
    ...componentsSection(values, localize),
    ...(shown(values, "checks") ? [richSection(values, "checks", localize)] : []),
    ...(shown(values, "notes") ? [richSection(values, "notes", localize)] : []),
    ...(shown(values, "secrets")
      ? [
          secretRegion(
            ["loreframe-recipe__section", "loreframe-recipe__section--secrets"],
            "secrets",
            label("secrets", localize),
            text(values, "secrets"),
          ),
        ]
      : []),
    richSection(values, "result", localize),
  ],
});

/* -------------------------------------------- */
/*  Definition                                  */
/* -------------------------------------------- */

const textField = (id: string): LoreframeTemplateField => ({
  id,
  type: "text",
  label: labelKey(id),
  defaultKey: placeholderKey(id),
  inspectorGroup: "general",
});

const richField = (id: string): LoreframeTemplateField => ({
  id,
  type: "richText",
  label: labelKey(id),
  defaultKey: placeholderKey(id),
});

const toggle = (id: string): LoreframeTemplateField => ({
  id: `show-${id}`,
  type: "boolean",
  label: labelKey(id),
  default: true,
  inspectorGroup: "sections",
});

export const recipeDefinition: LoreframeTemplateDefinition = {
  id: "recipe",
  version: 1,
  name: "LOREFRAME.Template.Recipe.Name",
  description: "LOREFRAME.Template.Recipe.Description",
  category: "campaign",
  type: "page",
  icon: "fa-solid fa-flask-vial",
  renderer: RECIPE_RENDERER,
  fields: [
    textField("label"),
    textField("title"),
    { id: "image", type: "image", label: "LOREFRAME.Field.Image", default: "", inspectorGroup: "general" },
    {
      id: "alt",
      type: "text",
      label: "LOREFRAME.Field.ImageAlt",
      defaultKey: "LOREFRAME.Field.ImageAltPlaceholder",
      imageAltFor: "image",
      inspectorGroup: "general",
    },
    { id: "ingredients", type: "links", label: labelKey("ingredients") },
    richField("description"),
    richField("requirements"),
    richField("checks"),
    richField("notes"),
    richField("secrets"),
    richField("result"),
    ...["requirements", "checks", "notes", "secrets"].map(toggle),
    {
      id: "image-position",
      type: "select",
      label: "LOREFRAME.Field.ImagePosition",
      options: RECIPE_IMAGE_POSITIONS,
      default: "left",
      inspectorGroup: "style",
    },
    {
      id: "density",
      type: "select",
      label: "LOREFRAME.Field.Density",
      options: RECIPE_DENSITIES,
      default: "comfortable",
      inspectorGroup: "style",
    },
  ],
  focusField: "title",
  presets: RECIPE_PRESETS,
  tags: ["recipe", "crafting", "alchemy", "ingredients", "components", "formula"],
  aliases: ["рецепт", "крафт", "зелье", "ингредиенты"],
};
