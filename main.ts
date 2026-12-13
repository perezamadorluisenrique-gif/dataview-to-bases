import { apiVersion, MarkdownView, Modal, Notice, Plugin, PluginSettingTab, Setting, TFile } from 'obsidian';
import type { App, Editor, MarkdownFileInfo, SettingDefinitionItem } from 'obsidian';

import { parseFields, planFields, removableSources, removeFieldLines, showValue } from './src/fields.ts';
import type { Plan } from './src/fields.ts';
import { buildReport, inlineFieldNames, planEdits, scanText } from './src/scan.ts';
import type { Edit, FileScan } from './src/scan.ts';
import { moreDefinitions, renderMore } from './src/more-link.ts';
import { HINT_DEFAULTS, cleanHintSettings, hintDue, hintUrl, hintsOff, markHintShown, renderHint } from './src/pro-hint.ts';
import type { HintSettings } from './src/pro-hint.ts';
import { leftSomeBehind } from './src/pro-tip.ts';
import { t as tr } from './src/i18n.ts';

interface Settings extends HintSettings {
  keepOriginal: boolean;
  reportPath: string;
  removeFields: boolean;
}

const DEFAULTS: Settings = {
  keepOriginal: true,
  reportPath: 'Dataview to Bases report.md',
  removeFields: true,
  ...HINT_DEFAULTS,
  proHintShown: {},
};

/** A note as it was before and right after the last move, so it can be put back. */
interface SavedNote {
  path: string;
  original: string;
  after: string;
}

interface LastMove {
  notes: SavedNote[];
}

/** Above this many characters the last move is only kept until Obsidian closes. */
const MAX_SAVED_CHARS = 4_000_000;

interface NoteResult {
  path: string;
  plan: Plan;
  /** Field lines taken out of the text. */
  removed: number;
  error?: string;
}

interface Candidate {
  file: TFile;
  plan: Plan;
}

type Unit = 'field' | 'property' | 'note' | 'conflict';

/** "3 fields", "1 note": the unit and its plural come from the catalog. */
const count = (n: number, unit: Unit) => tr(`unit.${unit}.${n === 1 ? 'one' : 'other'}`, { count: n });

function isLastMove(v: unknown): v is LastMove {
  const notes = (v as LastMove | undefined)?.notes;
  return (
    Array.isArray(notes) &&
    notes.every((n) => typeof n?.path === 'string' && typeof n.original === 'string' && typeof n.after === 'string')
  );
}

/** Front matter as the metadata cache has it, without its `position` entry. */
function cachedProperties(app: App, file: TFile): Record<string, unknown> {
  const fm = { ...(app.metadataCache.getFileCache(file)?.frontmatter ?? {}) } as Record<string, unknown>;
  delete fm.position;
  return fm;
}

export default class DataviewToBases extends Plugin {
  settings: Settings = { ...DEFAULTS };
  lastMove: LastMove | undefined;

  async onload() {
    await this.loadSettings();

    this.addCommand({
      id: 'convert-at-cursor',
      name: tr('command.convertAtCursor'),
      icon: 'arrow-right-left',
      editorCallback: (editor: Editor) => {
        void this.convert(editor, true);
      },
    });
    this.addCommand({
      id: 'convert-all',
      name: tr('command.convertAll'),
      icon: 'list-restart',
      editorCallback: (editor: Editor) => {
        void this.convert(editor, false);
      },
    });
    this.addCommand({
      id: 'scan-vault',
      name: tr('command.scanVault'),
      icon: 'scan-search',
      callback: () => {
        void this.scanVault();
      },
    });

    this.addCommand({
      id: 'move-fields-note',
      name: tr('command.moveNote'),
      icon: 'file-input',
      editorCheckCallback: (checking: boolean, _editor: Editor, ctx: MarkdownView | MarkdownFileInfo) => {
        if (!ctx.file) return false;
        if (!checking) void this.moveInNote(ctx);
        return true;
      },
    });
    this.addCommand({
      id: 'move-fields-vault',
      name: tr('command.moveVault'),
      icon: 'files',
      callback: () => {
        void this.moveInVault();
      },
    });
    this.addCommand({
      id: 'undo-move-fields',
      name: tr('command.undoMove'),
      icon: 'undo-2',
      callback: () => {
        void this.undoMove();
      },
    });

    this.addSettingTab(new DataviewToBasesSettingTab(this));
  }

  /**
   * Adds the properties first, then takes the field lines out of the text, so a
   * failure in between leaves a duplicate, never a lost value. Nothing is
   * overwritten: a property the note already has with another value is a conflict.
   */
  private async moveInFile(file: TFile, remove: boolean): Promise<{ result: NoteResult; saved?: SavedNote }> {
    const original = await this.app.vault.read(file);
    const parsed = parseFields(original);
    let plan = planFields(parsed, cachedProperties(this.app, file));
    const result: NoteResult = { path: file.path, plan, removed: 0 };
    try {
      if (plan.moves.length) {
        await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
          plan = planFields(parsed, fm);
          for (const m of plan.moves) fm[m.property] = Array.isArray(m.value) ? m.value.slice() : m.value;
        });
        result.plan = plan;
      }
      const sources = remove ? removableSources(plan) : [];
      if (sources.length) {
        let gone = false;
        await this.app.vault.process(file, (data) => {
          const out = removeFieldLines(data, sources);
          if (out === undefined) return data;
          gone = true;
          return out;
        });
        if (gone) result.removed = sources.length;
        else result.error = tr('move.changed');
      }
    } catch (e) {
      result.error = e instanceof Error ? e.message : String(e);
    }
    const after = await this.app.vault.read(file);
    return { result, saved: after !== original ? { path: file.path, original, after } : undefined };
  }

  private async remember(notes: SavedNote[]) {
    if (!notes.length) return;
    this.lastMove = { notes };
    await this.saveSettings();
  }

  private async moveInNote(ctx: MarkdownView | MarkdownFileInfo) {
    const file = ctx.file;
    if (!file) return;
    // what is on screen must be on disk before the note is read
    if (ctx instanceof MarkdownView) await ctx.save();
    const { result, saved } = await this.moveInFile(file, this.settings.removeFields);
    if (saved) await this.remember([saved]);
    const p = result.plan;
    const found = p.moves.length + p.same.length + p.conflicts.length;
    if (!found) {
      new Notice(p.skipped.length ? tr('move.noneMovable', { reason: p.skipped[0].reason }) : tr('move.none'));
      return;
    }
    const done = p.moves.length;
    const parts = [tr('move.done', { fields: count(done, 'field') })];
    if (p.conflicts.length) {
      parts.push(tr(p.conflicts.length === 1 ? 'move.conflicts.one' : 'move.conflicts.other', { count: p.conflicts.length, names: p.conflicts.map((c) => c.property).join(', ') }));
    }
    if (result.error) parts.push(result.error);
    if (saved) parts.push(tr('move.undoHint', { command: tr('command.undoMove') }));
    new Notice(parts.join(' '), 10000);
  }

  private async moveInVault() {
    const found: Candidate[] = [];
    for (const file of this.app.vault.getMarkdownFiles()) {
      const text = await this.app.vault.cachedRead(file);
      if (!text.includes('::')) continue;
      const parsed = parseFields(text);
      if (!parsed.fields.length && !parsed.skipped.length) continue;
      found.push({ file, plan: planFields(parsed, cachedProperties(this.app, file)) });
    }
    found.sort((a, b) => a.file.path.localeCompare(b.file.path));
    if (!found.length) {
      new Notice(tr('vault.none'));
      return;
    }
    new MoveFieldsModal(this.app, this, found, (files) => {
      void this.applyVault(files);
    }).open();
  }

  private async applyVault(files: TFile[]) {
    const saved: SavedNote[] = [];
    let fields = 0;
    let notes = 0;
    let left = 0;
    let errors = 0;
    for (const file of files) {
      const { result, saved: s } = await this.moveInFile(file, this.settings.removeFields);
      if (s) saved.push(s);
      if (result.plan.moves.length) notes++;
      fields += result.plan.moves.length;
      left += result.plan.conflicts.length;
      if (result.error) errors++;
    }
    await this.remember(saved);
    const parts = [tr('vault.moved', { props: count(fields, 'property'), notes: count(notes, 'note') })];
    if (left) parts.push(tr('vault.conflicts', { conflicts: count(left, 'conflict') }));
    if (errors) parts.push(tr('vault.errors', { notes: count(errors, 'note') }));
    if (saved.length) parts.push(tr('move.undoHint', { command: tr('command.undoMove') }));
    new Notice(parts.join(' '), 10000);
  }

  /** Puts back each note as it was, unless it was edited after the move. */
  private async undoMove() {
    const last = this.lastMove;
    if (!last) {
      new Notice(tr('undo.none'));
      return;
    }
    let restored = 0;
    let edited = 0;
    let missing = 0;
    for (const n of last.notes) {
      const file = this.app.vault.getAbstractFileByPath(n.path);
      if (!(file instanceof TFile)) {
        missing++;
        continue;
      }
      let did = false;
      await this.app.vault.process(file, (data) => {
        if (data !== n.after) return data;
        did = true;
        return n.original;
      });
      if (did) restored++;
      else edited++;
    }
    this.lastMove = undefined;
    await this.saveSettings();
    const parts = [tr('undo.restored', { notes: count(restored, 'note') })];
    if (edited) parts.push(tr(edited === 1 ? 'undo.edited.one' : 'undo.edited.other', { count: edited }));
    if (missing) parts.push(tr(missing === 1 ? 'undo.missing.one' : 'undo.missing.other', { count: missing }));
    new Notice(parts.join(' '), 8000);
  }

  /** Names of inline fields (key:: value) anywhere in the vault, which Bases cannot read. */
  private async inlineFields(): Promise<Set<string>> {
    const names = new Set<string>();
    for (const f of this.app.vault.getMarkdownFiles()) {
      const text = await this.app.vault.cachedRead(f);
      if (!text.includes('::')) continue;
      for (const n of inlineFieldNames(text)) names.add(n);
    }
    return names;
  }

  /**
   * Shows the result notice the command already shows. When something was left unconverted or flagged, it may
   * also carry one static Pro tip (fixed text, no network), at most once every 14 days. The conversion has no
   * window of its own, so its notice is the only place the plugin shows a tip.
   */
  private result(message: string, ms: number, statuses: ReadonlyArray<'full' | 'partly' | 'none'>): void {
    if (!leftSomeBehind(statuses) || !hintDue(this.settings, 'db-report')) {
      new Notice(message, ms);
      return;
    }
    Object.assign(this.settings, markHintShown(this.settings, 'db-report'));
    void this.saveSettings();
    const fragment = createFragment();
    const box = fragment.createDiv();
    box.createDiv({ text: message });
    const notice = new Notice(fragment, Math.max(ms, 15000));
    renderHint(
      box,
      {
        line: tr('hint.line'),
        more: tr('hint.more'),
        off: tr('hint.off'),
      },
      hintUrl('dataview-to-bases', 'db-report'),
      async () => {
        Object.assign(this.settings, hintsOff(this.settings));
        await this.saveSettings();
        notice.hide();
      },
    );
  }

  private async convert(editor: Editor, atCursor: boolean) {
    const inlineFields = await this.inlineFields();
    // read the note after the wait, so what is converted is what is on screen
    const text = editor.getValue();
    const cursor = editor.getCursor('from').line;
    const edits = planEdits(text, this.settings.keepOriginal, atCursor ? (b) => cursor >= b.start && cursor <= b.end : undefined, { inlineFields, appVersion: apiVersion });
    if (!edits.length) {
      new Notice(atCursor ? tr('convert.noCursor') : tr('convert.noQueries'));
      return;
    }
    const todo = edits.filter((e): e is Edit & { lines: string[] } => e.lines !== undefined);
    if (todo.length) {
      const lines = text.split('\n');
      // one transaction, so a single undo restores every query
      editor.transaction({
        changes: todo.map((e) => ({
          from: { line: e.block.start, ch: 0 },
          to: { line: e.block.end, ch: lines[e.block.end].length },
          text: e.lines.join('\n'),
        })),
      });
    }
    const skipped = edits.filter((e) => e.lines === undefined);
    if (atCursor) {
      const only = edits[0];
      this.result(
        only.lines
          ? `${tr('convert.converted')}${only.conversion.warnings.length ? ' ' + only.conversion.warnings.join(' ') : ''}`
          : `${tr('convert.notConverted', { reasons: only.conversion.reasons.join('; ') })}${only.conversion.advice?.length ? ' ' + tr('convert.whatToDo', { advice: only.conversion.advice[0] }) : ''}`,
        only.lines ? 6000 : 10000,
        [only.conversion.status],
      );
      return;
    }
    const first = skipped[0]?.conversion.reasons[0];
    this.result(
      tr('convert.summary', { done: todo.length, total: edits.length }) +
        (skipped.length ? ' ' + tr('convert.skipped', { count: skipped.length, reason: first ?? '' }) : ''),
      8000,
      edits.map((e) => e.conversion.status),
    );
  }

  private async scanVault() {
    const files = this.app.vault.getMarkdownFiles().filter((f) => f.path !== this.settings.reportPath);
    const scans: FileScan[] = [];
    const inlineFields = await this.inlineFields();
    for (const f of files) {
      const text = await this.app.vault.cachedRead(f);
      const s = scanText(f.path, text, { inlineFields, appVersion: apiVersion });
      if (s) scans.push(s);
    }
    scans.sort((a, b) => a.path.localeCompare(b.path));
    const report = buildReport(scans, files.length, new Date().toISOString().slice(0, 10));
    const path = this.settings.reportPath;
    const existing = this.app.vault.getAbstractFileByPath(path);
    let file: TFile;
    if (existing instanceof TFile) {
      await this.app.vault.modify(existing, report);
      file = existing;
    } else {
      const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
      if (dir && !this.app.vault.getAbstractFileByPath(dir)) await this.app.vault.createFolder(dir);
      file = await this.app.vault.create(path, report);
    }
    await this.app.workspace.getLeaf(false).openFile(file);
    this.result(tr('scan.done', { count: files.length, path }), 8000, scans.reduce<Array<'full' | 'partly' | 'none'>>((all, x) => all.concat(x.entries.map((e) => e.status)), []));
  }

  async loadSettings() {
    const { lastMove, ...rest } = ((await this.loadData()) ?? {}) as Partial<Settings> & { lastMove?: unknown };
    this.settings = { ...DEFAULTS, ...rest, ...cleanHintSettings(rest) };
    this.lastMove = isLastMove(lastMove) ? lastMove : undefined;
  }

  async saveSettings() {
    const size = this.lastMove?.notes.reduce((n, x) => n + x.original.length + x.after.length, 0) ?? 0;
    await this.saveData({ ...this.settings, lastMove: size <= MAX_SAVED_CHARS ? this.lastMove : undefined });
  }
}

/** Names and descriptions shared by the 1.13+ declarative tab and the older `display()`. */
const text = () => ({
  keepOriginal: { name: tr('settings.keepOriginal.name'), desc: tr('settings.keepOriginal.desc') },
  removeFields: { name: tr('settings.removeFields.name'), desc: tr('settings.removeFields.desc') },
  proHints: { name: tr('settings.proHints.name'), desc: tr('settings.proHints.desc') },
  reportPath: { name: tr('settings.reportPath.name'), desc: tr('settings.reportPath.desc') },
});

class DataviewToBasesSettingTab extends PluginSettingTab {
  plugin: DataviewToBases;

  constructor(plugin: DataviewToBases) {
    super(plugin.app, plugin);
    this.plugin = plugin;
  }

  /**
   * The settings, described rather than drawn. Obsidian 1.13 and later
   * renders this itself and indexes it for the settings search. Older
   * versions ignore it and call `display()`.
   */
  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      { ...text().keepOriginal, control: { type: 'toggle', key: 'keepOriginal', defaultValue: DEFAULTS.keepOriginal } },
      { ...text().removeFields, control: { type: 'toggle', key: 'removeFields', defaultValue: DEFAULTS.removeFields } },
      { ...text().reportPath, control: { type: 'text', key: 'reportPath', placeholder: DEFAULTS.reportPath, defaultValue: DEFAULTS.reportPath } },
      { ...text().proHints, control: { type: 'toggle', key: 'proHints', defaultValue: DEFAULTS.proHints } },
      ...(moreDefinitions() as SettingDefinitionItem[]),
    ];
  }

  getControlValue(key: string): unknown {
    return (this.plugin.settings as unknown as Record<string, unknown>)[key];
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    if (key === 'reportPath') {
      const p = String(value).trim() || DEFAULTS.reportPath;
      this.plugin.settings.reportPath = p.endsWith('.md') ? p : `${p}.md`;
    } else Object.assign(this.plugin.settings, { [key]: value });
    await this.plugin.saveSettings();
  }

  /** The pre-1.13 rendering, from the same text. Obsidian skips it once `getSettingDefinitions()` returns anything. */
  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName(text().keepOriginal.name)
      .setDesc(text().keepOriginal.desc)
      .addToggle((t) => t.setValue(this.plugin.settings.keepOriginal).onChange((v) => this.setControlValue('keepOriginal', v)));

    new Setting(containerEl)
      .setName(text().removeFields.name)
      .setDesc(text().removeFields.desc)
      .addToggle((t) => t.setValue(this.plugin.settings.removeFields).onChange((v) => this.setControlValue('removeFields', v)));

    new Setting(containerEl)
      .setName(text().reportPath.name)
      .setDesc(text().reportPath.desc)
      .addText((t) =>
        t
          .setPlaceholder(DEFAULTS.reportPath)
          .setValue(this.plugin.settings.reportPath)
          .onChange((v) => this.setControlValue('reportPath', v)),
      );
    new Setting(containerEl)
      .setName(text().proHints.name)
      .setDesc(text().proHints.desc)
      .addToggle((t) => t.setValue(this.plugin.settings.proHints).onChange((v) => this.setControlValue('proHints', v)));

    renderMore(this.containerEl, (el) => new Setting(el));
  }
}

/** Shows what the vault-wide move would do, per note, and lets the user pick the notes. */
class MoveFieldsModal extends Modal {
  private readonly picked = new Set<TFile>();
  private static readonly SHOWN = 300;

  constructor(
    app: App,
    private readonly plugin: DataviewToBases,
    private readonly found: Candidate[],
    private readonly onApply: (files: TFile[]) => void,
  ) {
    super(app);
  }

  onOpen() {
    const { contentEl } = this;
    this.setTitle(tr('modal.title'));
    const shown = this.found.slice(0, MoveFieldsModal.SHOWN);
    const todo = (c: Candidate) => c.plan.moves.length > 0 || c.plan.same.length > 0;
    shown.filter(todo).forEach((c) => this.picked.add(c.file));

    const fieldCount = this.found.reduce((n, c) => n + c.plan.moves.length, 0);
    contentEl.createEl('p', {
      text: `${tr(this.found.length === 1 ? 'modal.found.one' : 'modal.found.other', { count: this.found.length })} ${tr('modal.addable', { props: count(fieldCount, 'property') })}`,
    });
    if (this.found.length > shown.length) {
      contentEl.createEl('p', { cls: 'setting-item-description', text: tr('modal.showing', { count: shown.length }) });
    }

    new Setting(contentEl)
      .setName(text().removeFields.name)
      .setDesc(tr('modal.fieldsStay'))
      .addToggle((t) => t.setValue(this.plugin.settings.removeFields).onChange((v) => {
        this.plugin.settings.removeFields = v;
        void this.plugin.saveSettings();
      }));

    const list = contentEl.createDiv();
    const apply = new Setting(contentEl);
    let button: { setButtonText(text: string): unknown; setDisabled(disabled: boolean): unknown } | undefined;
    const refresh = () => {
      button?.setButtonText(tr('modal.apply', { notes: count(this.picked.size, 'note') }));
      button?.setDisabled(this.picked.size === 0);
    };

    for (const c of shown) {
      const row = list.createDiv({ cls: 'setting-item' });
      const info = row.createDiv({ cls: 'setting-item-info' });
      const label = info.createEl('label', { cls: 'setting-item-name' });
      const box = label.createEl('input', { type: 'checkbox' });
      box.checked = this.picked.has(c.file);
      box.disabled = !todo(c);
      box.addEventListener('change', () => {
        if (box.checked) this.picked.add(c.file);
        else this.picked.delete(c.file);
        refresh();
      });
      label.createSpan({ text: ` ${c.file.path}` });
      const lines = info.createDiv({ cls: 'setting-item-description' });
      const add = (text: string) => lines.createDiv({ text });
      const at = (fields: Array<{ line: number }>) => tr('row.line', { lines: fields.map((f) => f.line + 1).join(', ') });
      for (const m of c.plan.moves) add(`${m.property}: ${showValue(m.value)} (${at(m.fields)})`);
      for (const m of c.plan.same) add(tr('row.same', { property: m.property, at: at(m.fields) }));
      for (const x of c.plan.conflicts) {
        add(tr('row.conflict', { property: x.property, existing: showValue(x.existing), value: showValue(x.value), at: at(x.fields) }));
      }
      for (const x of c.plan.skipped) add(tr('row.skipped', { key: x.field.key, reason: x.reason, line: x.field.line + 1 }));
    }

    apply
      .addButton((b) => {
        button = b;
        b.setCta().onClick(() => {
          const files = this.found.map((c) => c.file).filter((f) => this.picked.has(f));
          this.close();
          this.onApply(files);
        });
      })
      .addButton((b) => b.setButtonText(tr('modal.cancel')).onClick(() => this.close()));
    refresh();
  }

  onClose() {
    this.contentEl.empty();
  }
}
