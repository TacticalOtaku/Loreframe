import type { LoreframeTemplateDefinition, TemplateRendererFn } from "../types";
import {
  CALLOUT_RENDERER,
  calloutRenderer,
  gmNoteDefinition,
  loreDefinition,
  noteDefinition,
  readAloudDefinition,
  secretDefinition,
  warningDefinition,
} from "./basic/callout";
import { CHECKLIST_RENDERER, checklistDefinition, checklistRenderer } from "./basic/checklist";
import {
  KEY_VALUE_RENDERER,
  keyValueDefinition,
  keyValueRenderer,
  STATS_RENDERER,
  statsRenderer,
  statsRowDefinition,
  TAGS_RENDERER,
  tagsDefinition,
  tagsRenderer,
} from "./basic/data-blocks";
import { DIVIDER_RENDERER, dividerDefinition, dividerRenderer } from "./basic/divider";
import { HEADING_RENDERER, headingDefinition, headingRenderer } from "./basic/heading";
import {
  HERO_IMAGE_RENDERER,
  heroImageDefinition,
  heroImageRenderer,
  imageTextDefinition,
  MEDIA_RENDERER,
  mediaContentDefinition,
  mediaRenderer,
} from "./basic/media-blocks";
import { GALLERY_RENDERER, galleryDefinition, galleryRenderer } from "./gallery/gallery";
import { RECIPE_RENDERER, recipeDefinition, recipeRenderer } from "./campaign/recipe";
import { LOCATION_RENDERER, locationDefinition, locationRenderer } from "./location/location";
import { WIKI_RENDERER, wikiDefinition, wikiRenderer } from "./wiki/wiki";
import { NPC_RENDERER, npcCardDefinition, npcDossierDefinition, npcRenderer } from "./npc/npc";
import {
  QUOTE_RENDERER,
  quoteDefinition,
  quoteRenderer,
  SUBTITLE_RENDERER,
  subtitleDefinition,
  subtitleRenderer,
} from "./basic/text-blocks";
import {
  CARD_GRID_RENDERER,
  cardGridDefinition,
  cardGridRenderer,
  columnDefinitions,
  COLUMNS_RENDERER,
  columnsRenderer,
  HERO_CONTENT_RENDERER,
  heroContentDefinition,
  heroContentRenderer,
} from "./layouts/layouts";

export { BUILT_IN_PRESETS } from "./presets";

export const BUILT_IN_RENDERERS: readonly [string, TemplateRendererFn][] = [
  [HEADING_RENDERER, headingRenderer],
  [SUBTITLE_RENDERER, subtitleRenderer],
  [DIVIDER_RENDERER, dividerRenderer],
  [QUOTE_RENDERER, quoteRenderer],
  [CALLOUT_RENDERER, calloutRenderer],
  [MEDIA_RENDERER, mediaRenderer],
  [HERO_IMAGE_RENDERER, heroImageRenderer],
  [KEY_VALUE_RENDERER, keyValueRenderer],
  [CHECKLIST_RENDERER, checklistRenderer],
  [TAGS_RENDERER, tagsRenderer],
  [STATS_RENDERER, statsRenderer],
  [GALLERY_RENDERER, galleryRenderer],
  [COLUMNS_RENDERER, columnsRenderer],
  [HERO_CONTENT_RENDERER, heroContentRenderer],
  [CARD_GRID_RENDERER, cardGridRenderer],
  [NPC_RENDERER, npcRenderer],
  [LOCATION_RENDERER, locationRenderer],
  [WIKI_RENDERER, wikiRenderer],
  [RECIPE_RENDERER, recipeRenderer],
];

/** Built-in templates in the order spec §17 lists them; menus and the library follow this order. */
export const BUILT_IN_TEMPLATES: LoreframeTemplateDefinition[] = [
  headingDefinition,
  subtitleDefinition,
  dividerDefinition,
  quoteDefinition,
  readAloudDefinition,
  noteDefinition,
  warningDefinition,
  loreDefinition,
  gmNoteDefinition,
  secretDefinition,
  imageTextDefinition,
  heroImageDefinition,
  keyValueDefinition,
  checklistDefinition,
  tagsDefinition,
  statsRowDefinition,
  galleryDefinition,
  ...columnDefinitions,
  heroContentDefinition,
  mediaContentDefinition,
  cardGridDefinition,
  npcCardDefinition,
  npcDossierDefinition,
  locationDefinition,
  wikiDefinition,
  recipeDefinition,
];
