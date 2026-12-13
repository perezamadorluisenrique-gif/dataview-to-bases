// The source of the message keys and the fallback language. Every other file in
// this folder must have exactly these keys and the same {placeholders}; the
// build fails on a missing or extra key and `tests/i18n.test.ts` checks the rest.
// Generated from obsidian-dev/tools/i18n/catalogs/<plugin>.txt by catalogs.mjs.
const en = {
  // Commands
  'command.convertAtCursor': 'Convert Dataview query at cursor to Bases',
  'command.convertAll': 'Convert all Dataview queries in this note',
  'command.scanVault': 'Scan vault for Dataview queries',
  'command.moveNote': 'Move inline fields to properties in this note',
  'command.moveVault': 'Move inline fields to properties in the vault…',
  'command.undoMove': 'Undo the last move of inline fields',

  // Counts used inside sentences
  'unit.field.one': '{count} field',
  'unit.field.other': '{count} fields',
  'unit.property.one': '{count} property',
  'unit.property.other': '{count} properties',
  'unit.note.one': '{count} note',
  'unit.note.other': '{count} notes',
  'unit.conflict.one': '{count} conflict',
  'unit.conflict.other': '{count} conflicts',

  // Moving fields in one note
  'move.none': 'No inline fields in this note.',
  'move.noneMovable': 'No inline field could be moved ({reason}).',
  'move.done': 'Moved {fields} to properties.',
  'move.conflicts.one': '{count} property was left alone because the note already has a different value ({names}).',
  'move.conflicts.other': '{count} properties were left alone because the note already has a different value ({names}).',
  'move.changed': 'The note changed while it was being updated, so the fields were left in the text.',
  'move.undoHint': 'Run "{command}" to revert.',

  // Moving fields in the vault
  'vault.none': 'No inline fields found in the vault.',
  'vault.moved': 'Moved {props} in {notes}.',
  'vault.conflicts': '{conflicts} left alone.',
  'vault.errors': '{notes} could not be fully updated.',

  // Undo
  'undo.none': 'There is no move to undo.',
  'undo.restored': 'Restored {notes}.',
  'undo.edited.one': '{count} note was edited since and left as they are.',
  'undo.edited.other': '{count} notes were edited since and left as they are.',
  'undo.missing.one': '{count} note is gone or renamed.',
  'undo.missing.other': '{count} notes are gone or renamed.',

  // Converting queries
  'convert.noCursor': 'The cursor is not inside a Dataview query.',
  'convert.noQueries': 'No Dataview queries in this note.',
  'convert.converted': 'Converted to Bases.',
  'convert.notConverted': 'Not converted: {reasons}.',
  'convert.whatToDo': 'What to do: {advice}.',
  'convert.summary': 'Converted {done} of {total} queries.',
  'convert.skipped': '{count} left unchanged (first reason: {reason}). Run the vault scan for details.',
  'scan.done': 'Scanned {count} notes. Report: {path}',

  // Pro tip
  'hint.line': 'Before you switch, Dataview to Bases Pro runs each converted query in both Dataview and Bases and lists the ones that differ, and fixes mixed property types.',
  'hint.more': 'Learn more',
  'hint.off': 'Don\'t show again',

  // Modal
  'modal.title': 'Move inline fields to properties',
  'modal.found.one': '{count} note has inline fields.',
  'modal.found.other': '{count} notes have inline fields.',
  'modal.addable': '{props} can be added. Nothing is overwritten, and you can undo the move afterwards.',
  'modal.showing': 'Showing the first {count} notes. Run the command again after this one to see the rest.',
  'modal.fieldsStay': 'Fields inside a sentence always stay in the text.',
  'modal.apply': 'Move fields in {notes}',
  'modal.cancel': 'Cancel',
  'row.line': 'line {lines}',
  'row.same': '{property}: already has this value ({at})',
  'row.conflict': '{property}: kept {existing}, not {value}. Left in the text ({at})',
  'row.skipped': '{key}:: skipped, {reason} (line {line})',

  // Settings
  'settings.keepOriginal.name': 'Keep the original query',
  'settings.keepOriginal.desc': 'Leave the Dataview query under the new block, inside a comment that only shows while editing.',
  'settings.removeFields.name': 'Remove the fields from the text',
  'settings.removeFields.desc': 'When moving inline fields to properties, take lines like "status:: done" out of the note. Fields inside a sentence, like [status:: done], always stay in the text and are only copied.',
  'settings.proHints.name': 'Show Pro tips',
  'settings.proHints.desc': 'Now and then, one line about Dataview to Bases Pro (paid) right where it would help, at most once every 14 days per place. Fixed text: no network, no tracking.',
  'settings.reportPath.name': 'Report note',
  'settings.reportPath.desc': 'Where the vault scan writes its report. The note is replaced on every scan.',
} as const;

export default en;
