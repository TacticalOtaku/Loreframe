import { htmlToText, secretText } from "../html-text";
import type { LoreframeItemData, LoreframeNpcData, LoreframeSystemAdapter } from "../types";

/**
 * dnd5e 6.1.2 adapter (spec §34, §35). The only code that knows dnd5e's Actor & Item data models:
 * - Actor: `system.details.{type, race, alignment, cr, ideal, bond, flaw, biography}` (NPCData / CharacterData)
 *   and, for player characters, `details.{appearance, trait}` and class items.
 * - Item: `system.{type.label, rarity, price, weight, description.value, identified, unidentified}`.
 * Everything is read defensively.
 */
export interface Dnd5eAdapterDeps {
  /** `dnd5e.utils.formatCR`. */
  formatCR(cr: number): string;
  format(key: string, data: Record<string, string>): string;
  itemRarityLabel?(key: string): string;
  itemTypeLabel?(type: string): string;
  currencyLabel?(denomination: string): string;
  isGM?(): boolean;
}

const DEFAULT_PORTRAIT = /(^|\/)icons\/svg\/(mystery-man|item-bag)\.svg$/;

type Bag = Record<string, unknown>;

const bag = (value: unknown): Bag => (typeof value === "object" && value !== null ? (value as Bag) : {});
const str = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

export function createDnd5eAdapter(deps: Dnd5eAdapterDeps): LoreframeSystemAdapter {
  return {
    id: "dnd5e",
    systemId: "dnd5e",
    documentTypes: ["Actor", "Item"],
    canHandle: (document) => {
      const doc = bag(document);
      if (doc.documentName === "Actor") return doc.type === "npc" || doc.type === "character";
      return doc.documentName === "Item";
    },
    getNpcData: (document) => {
      const doc = bag(document);
      return doc.documentName === "Actor" ? toNpcData(doc, deps) : null;
    },
    getItemData: (document) => {
      const doc = bag(document);
      return doc.documentName === "Item" ? toItemData(doc, deps) : null;
    },
  };
}

function toNpcData(actor: Bag, deps: Dnd5eAdapterDeps): LoreframeNpcData {
  const details = bag(bag(actor.system).details);
  const biography = bag(details.biography);
  const isCharacter = actor.type === "character";
  // details.race is the species Item, or an unresolved id string when the item is missing.
  const species = str(bag(details.race).name);
  const cr = typeof details.cr === "number" ? details.cr : null;
  const challenge =
    !isCharacter && cr !== null
      ? deps.format("LOREFRAME.Integration.Dnd5e.Challenge", { cr: deps.formatCR(cr) })
      : "";
  const image = str(actor.img);

  const publicBio = str(biography.public);
  const privateBio = str(biography.value);
  // Public text never includes Foundry secrets; they only ever go into the GM secret of the snapshot.
  const publicText = htmlToText(publicBio);
  const privateText = htmlToText(privateBio);
  const gmText = [
    isCharacter ? secretText(privateBio) : htmlToText(privateBio, { keepSecrets: true }),
    secretText(publicBio),
  ]
    .filter(Boolean)
    .join("\n\n");

  return {
    uuid: str(actor.uuid),
    name: str(actor.name),
    image: DEFAULT_PORTRAIT.test(image) ? "" : image,
    ancestry: species || str(bag(details.type).label),
    occupation: isCharacter ? classSummary(actor) : "",
    role: [challenge, str(details.alignment)].filter(Boolean).join(" · "),
    // NPC sheets are GM material: only the public biography is shown openly. A player character's biography is
    // already visible to its players.
    summary: isCharacter ? publicText || privateText : publicText,
    appearance: isCharacter ? str(details.appearance) : "",
    personality: isCharacter ? str(details.trait) : "",
    motivation: str(details.ideal),
    relationships: str(details.bond),
    fears: str(details.flaw),
    secrets: gmText,
  };
}

function classSummary(actor: Bag): string {
  const classes = bag(actor.itemTypes).class;
  if (!Array.isArray(classes)) return "";
  return classes
    .map((item) => {
      const name = str(bag(item).name);
      const levels = bag(bag(item).system).levels;
      return name && typeof levels === "number" ? `${name} ${levels}` : name;
    })
    .filter(Boolean)
    .join(" / ");
}

function toItemData(item: Bag, deps: Dnd5eAdapterDeps): LoreframeItemData {
  const system = bag(item.system);
  const unidentified = bag(system.unidentified);
  const hideIdentified = system.identified === false && deps.isGM?.() !== true;

  const rawName = str(item.name);
  const name = hideIdentified ? str(unidentified.name) || rawName : rawName;
  const image = str(item.img);

  const description = bag(system.description);
  const descHtml = hideIdentified
    ? str(unidentified.description) || str(description.value)
    : str(description.value);

  const typeLabel = str(bag(system.type).label);
  const itemType = str(item.type);
  const category = typeLabel || (itemType ? (deps.itemTypeLabel?.(itemType) ?? itemType) : "");

  const rarityKey = str(system.rarity);
  const rarity = rarityKey ? (deps.itemRarityLabel?.(rarityKey) ?? rarityKey) : "";

  const priceBag = bag(system.price);
  const priceValue = typeof priceBag.value === "number" && priceBag.value > 0 ? priceBag.value : null;
  const denom = str(priceBag.denomination);
  const price =
    priceValue !== null ? `${priceValue}${denom ? ` ${deps.currencyLabel?.(denom) ?? denom}` : ""}` : "";

  const weightBag = bag(system.weight);
  const weightValue = typeof weightBag.value === "number" && weightBag.value > 0 ? weightBag.value : null;
  const units = str(weightBag.units);
  const weight = weightValue !== null ? `${weightValue}${units ? ` ${units}` : ""}` : "";

  return {
    uuid: str(item.uuid),
    name,
    image: DEFAULT_PORTRAIT.test(image) ? "" : image,
    category,
    rarity,
    price,
    weight,
    summary: htmlToText(descHtml),
    secrets: hideIdentified ? "" : secretText(descHtml),
  };
}
