// @ts-check
'use strict';

const vscode = require('vscode');
const { MergePanel } = require('./panel');

/** @param {vscode.ExtensionContext} context */
function activate(context) {
  context.subscriptions.push(
    vscode.commands.registerCommand('multiRepoMerge.open', async () => {
      const api = await getGitApi();
      if (api) MergePanel.show(context, api);
    }),
  );
}

/** @returns {Promise<import('./git-api').API | undefined>} */
async function getGitApi() {
  /** @type {vscode.Extension<import('./git-api').GitExtension> | undefined} */
  const extension = vscode.extensions.getExtension('vscode.git');
  if (!extension) {
    void vscode.window.showErrorMessage('The built-in Git extension is not available.');
    return undefined;
  }
  const gitExtension = extension.isActive ? extension.exports : await extension.activate();
  if (!gitExtension.enabled) {
    void vscode.window.showErrorMessage('Git is turned off. Enable the "git.enabled" setting to merge across repositories.');
    return undefined;
  }
  const api = gitExtension.getAPI(1);
  if (api.state !== 'initialized') {
    await new Promise((resolve) => {
      const subscription = api.onDidChangeState((state) => {
        if (state === 'initialized') {
          subscription.dispose();
          resolve(undefined);
        }
      });
    });
  }
  return api;
}

function deactivate() {
  MergePanel.current?.dispose();
}

module.exports = { activate, deactivate };
