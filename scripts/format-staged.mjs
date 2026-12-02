#!/usr/bin/env node
// Formats only the staged lines of the given TS/JS files with the TypeScript
// language service formatter from the example's own `typescript` install.
// Untouched lines are left alone, so committing never reformats a whole file.
// lint-staged hides unstaged hunks before this runs and restages the result.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const examples = ['branded-extension', 'mpp-merchant-cashout'];
// Rewritten wholesale by branded-extension/scripts/rebrand.mjs.
const generated = /\.generated\.ts$/;

const baseSettings = {
  baseIndentSize: 0,
  indentSize: 2,
  tabSize: 2,
  convertTabsToSpaces: true,
  newLineCharacter: '\n',
  indentStyle: 2, // Smart
  insertSpaceAfterCommaDelimiter: true,
  insertSpaceAfterSemicolonInForStatements: true,
  insertSpaceBeforeAndAfterBinaryOperators: true,
  insertSpaceAfterConstructor: false,
  insertSpaceAfterKeywordsInControlFlowStatements: true,
  insertSpaceAfterFunctionKeywordForAnonymousFunctions: true,
  insertSpaceAfterOpeningAndBeforeClosingNonemptyParenthesis: false,
  insertSpaceAfterOpeningAndBeforeClosingNonemptyBrackets: false,
  insertSpaceAfterOpeningAndBeforeClosingNonemptyBraces: true,
  insertSpaceAfterOpeningAndBeforeClosingEmptyBraces: false,
  insertSpaceAfterOpeningAndBeforeClosingTemplateStringBraces: false,
  insertSpaceAfterOpeningAndBeforeClosingJsxExpressionBraces: false,
  insertSpaceAfterTypeAssertion: false,
  insertSpaceBeforeFunctionParenthesis: false,
  insertSpaceBeforeTypeAnnotation: false,
  placeOpenBraceOnNewLineForFunctions: false,
  placeOpenBraceOnNewLineForControlBlocks: false,
  semicolons: 'ignore',
  trimTrailingWhitespace: true,
};

/** @typedef {{ span: { start: number, length: number }, newText: string }} TextChange */
/** @typedef {Array<[number, number]>} LineRanges */

/** @type {Map<string, any>} The example's `typescript` module, untyped at the root. */
const typescriptCache = new Map();
/** @param {string} example */
function loadTypescript(example) {
  if (!typescriptCache.has(example)) {
    const manifest = path.join(root, example, 'package.json');
    if (!existsSync(path.join(root, example, 'node_modules', 'typescript'))) {
      throw new Error(`Run \`npm ci --prefix ${example}\` before committing.`);
    }
    typescriptCache.set(example, createRequire(manifest)('typescript'));
  }
  return typescriptCache.get(example);
}

/** @param {string} relative */
function exampleFor(relative) {
  const owner = examples.find((example) => relative.startsWith(`${example}/`));
  if (owner) return owner;
  // Root tooling files borrow whichever example toolchain is installed.
  const installed = examples.find((example) =>
    existsSync(path.join(root, example, 'node_modules', 'typescript')),
  );
  if (!installed) throw new Error('Install an example (npm ci --prefix <example>) first.');
  return installed;
}

// 1-based inclusive line ranges added or changed in the index for `relative`.
/** @param {string} relative @returns {LineRanges} */
function stagedLineRanges(relative) {
  const diff = execFileSync(
    'git',
    ['diff', '--cached', '--no-color', '--no-ext-diff', '--unified=0', '--', relative],
    { cwd: root, encoding: 'utf8' },
  );
  /** @type {LineRanges} */
  const ranges = [];
  for (const match of diff.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)) {
    const start = Number(match[1]);
    const count = match[2] === undefined ? 1 : Number(match[2]);
    if (count > 0) ranges.push([start, start + count - 1]);
  }
  return ranges;
}

// The TS formatter indents some continuations (object literals in ternaries,
// union members, inline types) shallower than the existing code, which
// indents them from the opening bracket. Keep a deeper space indent when it
// is at most one level past the previous non-blank line's indent or its last
// opening bracket; fix tabs, odd indents and anything further off.
/** @param {string} text @param {TextChange} edit */
function isStyleIndentChange(text, edit) {
  const { start, length } = edit.span;
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  if (text.slice(lineStart, start).trim() !== '') return false;
  if (text.slice(start, start + length).trim() !== '' || edit.newText.trim() !== '') return false;
  const next = text[start + length];
  if (next === undefined || next === '\n' || next === '\r') return false;
  const current = text.slice(lineStart, start + length);
  const suggested = text.slice(lineStart, start) + edit.newText;
  const step = baseSettings.indentSize;
  if (!/^ *$/.test(current) || !/^ *$/.test(suggested) || current.length % step !== 0) {
    return false;
  }
  const previous = text.slice(0, lineStart).trimEnd();
  const previousLine = previous.slice(previous.lastIndexOf('\n') + 1);
  const previousIndent = previousLine.length - previousLine.trimStart().length;
  const opener = Math.max(...['{', '[', '('].map((bracket) => previousLine.lastIndexOf(bracket)));
  const limit = Math.max(previousIndent, opener) + step;
  return current.length > suggested.length && current.length <= limit;
}

/** @param {any} ts @param {string} fileName @param {string} text @param {LineRanges} ranges */
function formatRanges(ts, fileName, text, ranges) {
  const host = {
    getCompilationSettings: () => ({ allowJs: true }),
    getScriptFileNames: () => [fileName],
    getScriptVersion: () => '1',
    getScriptSnapshot: (/** @type {string} */ name) =>
      name === fileName ? ts.ScriptSnapshot.fromString(text) : undefined,
    getCurrentDirectory: () => root,
    getDefaultLibFileName: () => 'lib.d.ts',
    fileExists: (/** @type {string} */ name) => name === fileName,
    readFile: (/** @type {string} */ name) => (name === fileName ? text : undefined),
  };
  const service = ts.createLanguageService(host, ts.createDocumentRegistry());
  const lineStarts = ts.computeLineStarts(text);
  const offset = (/** @type {number} */ line) => (line - 1 < lineStarts.length ? lineStarts[line - 1] : text.length);

  /** @type {TextChange[]} */
  const edits = [];
  for (const [first, last] of ranges) {
    const start = offset(first);
    const end = last < lineStarts.length ? lineStarts[last] - 1 : text.length;
    edits.push(...service.getFormattingEditsForRange(fileName, start, end, baseSettings));
  }
  const unique = new Map(
    edits
      .filter((edit) => !isStyleIndentChange(text, edit))
      .map((edit) => [`${edit.span.start}:${edit.span.length}`, edit]),
  );
  let result = text;
  for (const edit of [...unique.values()].sort((a, b) => b.span.start - a.span.start)) {
    result =
      result.slice(0, edit.span.start) +
      edit.newText +
      result.slice(edit.span.start + edit.span.length);
  }
  service.dispose();
  return result;
}

let changed = 0;
for (const file of process.argv.slice(2)) {
  const absolute = path.resolve(file);
  const relative = path.relative(root, absolute).split(path.sep).join('/');
  if (generated.test(relative)) continue;
  // A mangled path would otherwise look like a file with no staged lines.
  if (!existsSync(absolute)) throw new Error(`Staged file not found: ${relative}`);
  const ranges = stagedLineRanges(relative);
  if (ranges.length === 0) continue;
  const ts = loadTypescript(exampleFor(relative));
  const text = readFileSync(absolute, 'utf8');
  const formatted = formatRanges(ts, absolute, text, ranges);
  if (formatted !== text) {
    writeFileSync(absolute, formatted);
    changed += 1;
    console.log(`formatted staged lines in ${relative}`);
  }
}
if (changed === 0) console.log('staged TS/JS lines already formatted');
