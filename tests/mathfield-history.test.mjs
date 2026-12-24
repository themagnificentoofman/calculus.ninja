import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {installDeleteHistory} from '../lib/mathfield-history.ts';

const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).dependencies.mathlive;

// Mirror the pinned editor's command order. Its native history owns selection,
// shortcut grouping and undo/redo. Exercise the values we ask it to record.
function mountedField() {
  const saved = [];
  const editor = {snapshot(action) {saved.push([action, this.value]);}, value: '123'};
  const field = {_mathfield: editor, getValue: () => editor.value};
  const dispose = installDeleteHistory(field, version);
  return {editor, saved, dispose};
}

test('visual delete records the result for Redo and leaves other snapshots synchronous', async () => {
  assert.equal(version, '0.111.4', 'Recheck native delete history before changing MathLive');
  for (const [action, result] of [['deleteBackward', '12'], ['deleteForward', '23'], ['deleteAll', '']]) {
    const {editor, saved, dispose} = mountedField();
    editor.snapshot('insert-mord');
    editor.snapshot(action);
    editor.value = result;
    await Promise.resolve();
    assert.deepEqual(saved, [['insert-mord', '123'], [action, result]]);
    editor.snapshot('delete'); // Placeholder replacement is already complete.
    assert.deepEqual(saved[2], ['delete', result]);
    dispose();
  }
});

test('an empty delete, a canceled edit and a disposed question leave history alone', async () => {
  const {editor, saved, dispose} = mountedField();
  editor.value = '';
  editor.snapshot('deleteBackward');
  await Promise.resolve();
  editor.value = '4';
  editor.snapshot('deleteForward');
  await Promise.resolve();
  editor.snapshot('deleteBackward');
  editor.value = '';
  dispose();
  await Promise.resolve();
  assert.deepEqual(saved, []);
  editor.snapshot('deleteBackward');
  assert.deepEqual(saved, [['deleteBackward', '']]);
});
