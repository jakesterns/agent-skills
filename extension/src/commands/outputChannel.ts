/**
 * outputChannel.ts — Lazy singleton for the "Agent Skills" output channel
 *
 * Commands write detailed diagnostics here when something goes wrong so the
 * user can review the full scan report or stack trace without it cluttering
 * the notification toast.
 */

import * as vscode from 'vscode';

let channel: vscode.OutputChannel | null = null;

export function getOrCreateOutputChannel(): vscode.OutputChannel {
  if (!channel) {
    channel = vscode.window.createOutputChannel('Agent Skills');
  }
  return channel;
}
