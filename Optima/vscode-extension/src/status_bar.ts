import * as vscode from 'vscode';

export class OptimaStatusBar {
  private item: vscode.StatusBarItem;

  constructor() {
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    this.item.command = 'optima.refresh';
    this.item.show();
    this.setNoProject();
  }

  setNoProject(): void {
    this.item.text = '$(shield) Optima: no project';
    this.item.tooltip = 'Optima: No project detected for this workspace';
    this.item.backgroundColor = undefined;
    this.item.color = new vscode.ThemeColor('descriptionForeground');
  }

  setClean(projectName: string): void {
    this.item.text = `$(shield) Optima: ${projectName} $(check)`;
    this.item.tooltip = `Optima: ${projectName} — No spec violations`;
    this.item.backgroundColor = undefined;
    this.item.color = new vscode.ThemeColor('testing.iconPassed');
  }

  setWarning(projectName: string, count: number): void {
    this.item.text = `$(shield) Optima: ${projectName} $(warning) ${count}`;
    this.item.tooltip = `Optima: ${projectName} — ${count} violation${count > 1 ? 's' : ''} detected`;
    this.item.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    this.item.color = undefined;
  }

  setCritical(projectName: string, count: number): void {
    this.item.text = `$(shield) Optima: ${projectName} $(error) ${count}`;
    this.item.tooltip = `Optima: ${projectName} — ${count} critical violation${count > 1 ? 's' : ''}`;
    this.item.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
    this.item.color = undefined;
  }

  setScanning(projectName: string): void {
    this.item.text = `$(shield) Optima: ${projectName} $(sync~spin)`;
    this.item.tooltip = 'Optima: Scanning for violations...';
    this.item.backgroundColor = undefined;
    this.item.color = undefined;
  }

  dispose(): void {
    this.item.dispose();
  }
}
