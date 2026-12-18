# Changelog

## 0.4.1

### Fixed

- Unpinned sidebar pin buttons no longer reserve blank space on desktop when idle. They appear when you hover a row or focus it with the keyboard, giving long titles their full width and keeping ownership indicators aligned with the right edge (#17).
- Pinned sidebar buttons stay at full opacity when hovering their row, and focusing a pin button with the keyboard shows it at full opacity.

## 0.4.0

### Added

- **Left-edge Bookmark Dock & RPG Quest Tracker:** A compact translucent tab on the left edge of the screen slides open on hover or drag-and-drop, with a toggle to keep it open. Pin Journals, Actors, Items, Scenes, RollTables, Macros, or Folders from sheet title bars, sidebar directories, context menus, or by dragging them directly onto the dock.
  - Group pinned documents into collapsible stacks by dropping items onto each other or creating named stacks, and switch sorting between manual order, name, type, and recently pinned.
  - Pinned folders follow live changes in the sidebar and can switch between a nested subfolder hierarchy and a flat document list.
  - Pinned Journals containing Loreframe checklists automatically open in an expandable RPG Quest view showing progress bars, Foundry content links, an option to hide finished tasks, and live checkbox toggling for page owners (read-only for everyone else).
- **Recipe template (`recipe`)**: Added a crafting and alchemy template in the **Campaign** category with an optional result item, metadata fields, tools, ingredients, step-by-step instructions, optional **GM Secrets**, and **Editorial / Minimal / Arcane / Bestiary** preset styles.
- **`dnd5e` Item drop prompts**: Dragging an Item onto a Journal page in `dnd5e` now lets you insert a standard Foundry link, an Image + Text card, or a **Recipe** block populated from the Item.

### Changed

- Updated compatibility and system integrations for **Foundry VTT 14.371** and **`dnd5e` 6.1.2**.
- Restricted View-mode checklist checkboxes to read-only for players without Owner access on the page, and serialized rapid clicks so neighboring task toggles save in order.
- Added default Foundry VTT data directory lookup on macOS and Linux to the local deploy helper.

### Fixed

- Pressing `Enter` inside a completed checklist item no longer carries the checked state onto the new line below it.
- Kept Loreframe table styles intact inside `dnd5e` journal sheets instead of letting system table striping override them.

### Performance

- Cut redundant DOM updates while typing inside blocks, skipped unnecessary HTML inspection when pasting plain content, and sped up catalog search and block rebuilding.

## 0.3.1

### Added

- **Checklist block template (`checklist`)**: a task list with nested subtasks and interactive checkboxes that dim and
  cross out completed items. Supports Notion-style editor ergonomics (`Tab` / `Shift+Tab` to indent/promote subtasks,
  `Enter` to promote an empty subtask or exit at the bottom of the list, `Backspace` at the start of a subtask to
  promote it, `Alt+Up/Down` to reorder items, and clicking or `Ctrl+Enter` / `Cmd+Enter` to toggle) plus persistent
  clicking in Journal View mode for page owners while keeping Foundry `@UUID` links intact.

## 0.3.0

### Fixed

- Deleting a template of your own now also removes its identifier from Favorites and Recent preferences.
- Dropping an Actor cleanly detects when a zero-width drop location was deleted before insertion.

### Changed

- Unified user templates, preferences, system filtering and template editor state inside `TemplateCatalog` (while keeping stored variants whose base is temporarily unavailable).
- Consolidated template insertion (`createTemplateInserter`) and block lifecycle orchestration (`createBlockLifecycle`) behind explicit Foundry/UI adapters.
- Consolidated library session state (`createLibrarySession`) and document drop flow (`createDocumentDropHandler`).
- Simplified `LoreframeCore` public surface (`extraRenderers` option, internal renderer lookup).

### Development

- Migrated and expanded unit tests across catalog, insertion, block lifecycle, library session, inspector model and document drop flow.

## 0.2.2

### Fixed

- The block inspector stays open with your changes when a block cannot be updated (the editor was closed, the block
  was deleted or the update failed) instead of closing and dropping them.
- The template import limit counts characters, so a package written in Cyrillic or another non-Latin script is not
  rejected early for its byte size.

## 0.2.1

### Fixed

- **My Templates are no longer lost while their base is missing.** A template of your own whose base template or style
  was unavailable (a module that provides it disabled, an older Loreframe) was erased the next time any other template
  of your own was saved, deleted or imported. Such templates are now kept and come back with their base.
- Importing a template package rejects an oversized file before reading it.

### Changed

- Blocks made with an older version of their template are read-only, like newer ones, instead of offering an update
  that could never succeed: no template has a second version yet, and the unused migration code is removed.

### Development

- One class allow-list is shared by the markup serializer and the block rebuild.
- Smaller cleanups in the block document helpers and the core setup.

## 0.2.0

### Changed

- The manifest caps compatibility at Foundry 14 until the next core generation is tested; the release check requires
  `compatibility.maximum`.

### Development

- The build goes to `dist/module/`; `npm run release` writes `dist/loreframe-v<version>.zip` instead of the parent
  folder and never replaces an existing archive.
- Node.js 24 or newer, as in the other TacticalOtaku modules.

## 0.1.1

### Fixed

- **Writing is no longer lost when a block is edited in the inspector.**
  - Text typed outside the block's fields (for example a paragraph started with Enter after a title) is kept and
    moved below the block, with a notice.
  - Bold, italics and links in names, captions and other properties survive edits that do not change them.
  - A property split in two with Enter keeps both halves.
- **Link lists keep the author's text.** Entries with text around a link, rolls or other Foundry enrichers are no
  longer mangled; links to page headings (`#anchor`) are recognised.
- **GM secrets no longer leak into NPC snapshots.** Foundry secret blocks in an Actor's biography stay out of public
  text and go into the dossier's GM Secrets.
- **Actor drops behave like Foundry's own.** Positions follow edits made while the dialog is open (including
  co-authors), a selected text becomes the link label, and links on Journal pages are relative again.
- The inspector opens for the right block when the same block exists on several pages.

### Changed

- Deleting a structure, a layout or a block with writing asks for confirmation.
- My Templates appear in the editor menu's Favorites and Recent; deleted templates leave no traces there.
- The library keeps the style chosen for built-in templates when a template of your own is selected.
- Editing the same template of your own twice brings its window forward instead of opening another one.
- Pasting blocks copied outside Foundry also ignores formatting whitespace inside Wiki contents boxes and tables.
- The block toolbar measures its position at most once per frame while typing.
- Uses `ProseMirror.state.Plugin` instead of Foundry's legacy `ProseMirror.Plugin` re-export.
- `module.json` no longer caps compatibility at Foundry 14, matching the other TacticalOtaku modules.
- Development dependencies updated.

## 0.1.0

First version for Foundry VTT 14 (verified on 14.367).

### Editor and library

- Loreframe editor menu with Quick Blocks, Layouts, Structures, Favorites and Recent.
- Template Library with categories, search, preview, preset choice and favorites.
- Block toolbar (Edit, Duplicate, Delete), with keyboard access through Alt+F10.
- Block inspector that edits properties, images, Foundry links, sections and style while keeping written text.

### Templates

- **Blocks:** Heading, Subtitle, Divider, Quote, Read Aloud, Note, Warning, Lore, GM Note, Secret, Image + Text,
  Hero Image, Key/Value List, Tags, Stats Row, Gallery (five modes).
- **Layouts:** columns (50/50, 33/66, 66/33, three), sidebars, Hero + Content, Media + Content, Card Grid.
- **Structures:**
  - NPC Card and NPC Dossier, with the Editorial, Minimal, Arcane and Bestiary presets and optional sections;
  - Location, with a nested Gallery, Foundry-linked lists and GM secrets;
  - Wiki Article, with an infobox, generated contents and related entries.

### Integrations and customization

- dnd5e integration: dropping an Actor into the editor offers a link, an NPC Card or an NPC Dossier (snapshot).
- My Templates: save, edit, duplicate, delete, import and export template variants.

### Platform

- Public API: templates, presets, system adapters, library, insertion.
- Hooks: `loreframeRegisterTemplates`, `loreframeReady`.
- Safe versioning: blocks of other versions are never rebuilt; outdated blocks are migrated on request.
- English and Russian localization; light and dark themes; narrow windows.
