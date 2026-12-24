import type { MathfieldElement } from 'mathlive';

/**
 * MathLive 0.111.4 snapshots delete commands before mutating the model.
 * Its undo manager expects the result of each command at that position.
 * Defer only those snapshots until the synchronous deletion has finished.
 * This keeps one native history for keyboard, toolbar and virtual keyboard.
 *
 * MathLive has no public snapshot hook. Limit this adapter to the pinned
 * version and the mounted field. Recheck deletion when updating MathLive.
 */
export function installDeleteHistory(field: MathfieldElement, version: string) {
  type Editor = { snapshot: (operation?: string) => void };
  const editor = (field as unknown as { _mathfield?: Editor })._mathfield;
  if (version !== '0.111.4' || typeof editor?.snapshot !== 'function') return () => {};

  const snapshot = editor.snapshot;
  const record = (operation?: string) => {
    // The separate "delete" snapshot for placeholder replacement is already
    // taken after the change. Cut and insertion also have the correct order.
    if (!operation || !/^delete[A-Z]/.test(operation)) return snapshot.call(editor, operation);
    const before = field.getValue('latex');
    queueMicrotask(() => {
      // A boundary key or a canceled deletion must leave redo available.
      if (editor.snapshot === record && field.getValue('latex') !== before) {
        snapshot.call(editor, operation);
      }
    });
  };
  editor.snapshot = record;
  return () => {
    if (editor.snapshot === record) editor.snapshot = snapshot;
  };
}
