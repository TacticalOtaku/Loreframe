import { logger } from "../utils/logger";
import type { LoreframeItemData, LoreframeNpcData, LoreframeSystemAdapter } from "./types";

const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

export interface IntegrationManagerDeps {
  /** Active game system id. */
  systemId(): string;
  /** World setting: system integrations enabled. */
  enabled(): boolean;
}

/** Chooses the adapter for a document (spec §34). The only place that compares game system ids. */
export class IntegrationManager {
  readonly #adapters = new Map<string, LoreframeSystemAdapter>();
  readonly #deps: IntegrationManagerDeps;

  constructor(deps: IntegrationManagerDeps) {
    this.#deps = deps;
  }

  register(adapter: LoreframeSystemAdapter): void {
    if (typeof adapter.id !== "string" || !ID_PATTERN.test(adapter.id)) {
      throw new Error(`Invalid adapter id "${String(adapter.id)}"`);
    }
    if (typeof adapter.systemId !== "string" || !adapter.systemId) {
      throw new Error(`Adapter "${adapter.id}" needs a systemId`);
    }
    if (typeof adapter.canHandle !== "function") throw new Error(`Adapter "${adapter.id}" needs canHandle`);
    if (!Array.isArray(adapter.documentTypes)) throw new Error(`Adapter "${adapter.id}" needs documentTypes`);
    if (this.#adapters.has(adapter.id)) throw new Error(`Adapter "${adapter.id}" is already registered`);
    this.#adapters.set(adapter.id, Object.freeze({ ...adapter, documentTypes: [...adapter.documentTypes] }));
  }

  /** Whether an active adapter can turn documents of this type into Loreframe blocks. */
  handles(documentType: string): boolean {
    return this.#active().some((adapter) => {
      if (!adapter.documentTypes.includes(documentType)) return false;
      if (documentType === "Actor") return Boolean(adapter.getNpcData);
      if (documentType === "Item") return Boolean(adapter.getItemData);
      return Boolean(adapter.getNpcData || adapter.getItemData);
    });
  }

  npcData(document: unknown): LoreframeNpcData | null {
    return this.#readFromAdapters(document, (adapter) => adapter.getNpcData?.(document) ?? null);
  }

  itemData(document: unknown): LoreframeItemData | null {
    return this.#readFromAdapters(document, (adapter) => adapter.getItemData?.(document) ?? null);
  }

  #readFromAdapters<T>(document: unknown, read: (adapter: LoreframeSystemAdapter) => T | null): T | null {
    for (const adapter of this.#active()) {
      try {
        if (!adapter.canHandle(document)) continue;
        const data = read(adapter);
        if (data) return data;
      } catch (error) {
        logger.error(`System adapter "${adapter.id}" failed`, error);
      }
    }
    return null;
  }

  #active(): LoreframeSystemAdapter[] {
    if (!this.#deps.enabled()) return [];
    const systemId = this.#deps.systemId();
    return [...this.#adapters.values()].filter((adapter) => adapter.systemId === systemId);
  }
}
