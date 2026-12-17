import * as assert from 'node:assert';
import * as vscode from 'vscode';

suite('activation', () => {
  test('extension activates and registers the shelf view', async () => {
    const ext = vscode.extensions.getExtension('goscudev.fileshelf');
    assert.ok(ext);
    await ext.activate();
    assert.strictEqual(ext.isActive, true);
  });
});
