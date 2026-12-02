/**
 * Change Log display rows, sidebar summary and CSV export (no vscode import, unit-tested).
 */
import {
  ChangeEntry, EDITOR_LIKELY, EDITOR_USER, formatLines, formatLocalTime, formatPlusMinus, groupBursts, readEntries,
} from './changelogCore';

/** One display row (the same columns as get_change_log). */
export interface ChangeRow {
  editor: string;
  likely: boolean;
  time: string;
  iso: string;
  file: string;
  lines: string;
  pm: string;
  line: number;       // first changed line, for "open at"
  deleted: boolean;
}

export function toRow(e: ChangeEntry): ChangeRow {
  return {
    editor: e.editor,
    likely: e.editor === EDITOR_LIKELY,
    time: formatLocalTime(e.timestamp),
    iso: e.timestamp,
    file: e.file,
    lines: formatLines(e),
    pm: formatPlusMinus(e),
    line: e.ranges && e.ranges.length ? e.ranges[0][0] : 1,
    deleted: e.change === 'deleted',
  };
}

export function loadRows(root: string): ChangeRow[] { return groupBursts(readEntries(root)).map(toRow); }

export interface SidebarChangeLog {
  project: string | null;
  tracked: boolean;
  hookInstalled: boolean;
  showHookBanner: boolean;
  today: { user: number; ai: number; likely: number };
  rows: ChangeRow[];
}

export function sidebarData(project: string | null, root: string | null, tracked: boolean, hookInstalled: boolean,
  bannerDismissed: boolean): SidebarChangeLog {
  const rows = root ? loadRows(root) : [];
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const today = rows.filter((r) => Date.parse(r.iso) >= start.getTime());
  return {
    project, tracked, hookInstalled,
    showHookBanner: !!project && !hookInstalled && !bannerDismissed,
    today: {
      user: today.filter((r) => r.editor === EDITOR_USER).length,
      ai: today.filter((r) => r.editor !== EDITOR_USER).length,
      likely: today.filter((r) => r.likely).length,
    },
    rows: rows.slice(0, 10),
  };
}

const CSV_HEADER = ['Sr. no.', 'Editor', 'Date & time', 'File', 'Lines', 'Lines +/−'];

export function toCsv(rows: ChangeRow[]): string {
  const q = (s: string | number) => {
    const t = String(s);
    return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const lines = [CSV_HEADER.map(q).join(',')];
  rows.forEach((r, i) => lines.push([i + 1, r.editor, r.time, r.file, r.lines, r.pm].map(q).join(',')));
  return '﻿' + lines.join('\r\n') + '\r\n';
}
