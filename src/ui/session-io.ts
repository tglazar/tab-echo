import {
  MAX_IMPORT_FILE_BYTES,
  buildExportFilename,
  formatAutoSnapshotExport,
  formatSavedSessionsExport,
  parseSavedSessionsImport,
  type SessionExportFormat,
} from '../shared/export-import';
import { t, tCount } from '../shared/i18n';
import {
  MAX_SAVED_SESSIONS,
  type AutoSnapshot,
  type ImportSavedSessionsResult,
  type SavedSession,
} from '../shared/types';
import { copyTextToClipboard } from './clipboard';
import { el } from './components/dom';
import type { ToastController } from './components/toast';
import { downloadTextFile } from './download';
import { sendExtensionMessage } from './messaging';

export function createSessionsFileInput(onFileSelected: (file: File) => void): HTMLInputElement {
  const input = el('input', {
    className: 'visually-hidden',
    attrs: {
      type: 'file',
      accept: '.json,.txt,.md,application/json,text/plain,text/markdown',
      tabindex: '-1',
      'aria-hidden': 'true',
    },
  });
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    input.value = '';
    if (file) {
      onFileSelected(file);
    }
  });
  return input;
}

export async function runSavedSessionsExport(options: {
  format: SessionExportFormat;
  mode: 'download' | 'copy';
  toast: ToastController;
  sessions?: readonly SavedSession[];
}): Promise<boolean> {
  const { format, mode, toast } = options;
  let sessions: readonly SavedSession[];
  try {
    sessions =
      options.sessions ??
      (await sendExtensionMessage<SavedSession[]>({
        type: 'GET_SAVED_SESSIONS',
      }));
  } catch (err) {
    toast.show(err instanceof Error ? err.message : t('error.exportSessions'), 'error');
    return false;
  }

  const exported = formatSavedSessionsExport({ sessions, format });
  if (exported.sessionCount === 0) {
    toast.show(t('toast.noSessionsToExport'), 'info', 2200);
    return false;
  }

  if (mode === 'copy') {
    const ok = await copyTextToClipboard(exported.content);
    toast.show(
      ok
        ? t('toast.copiedSessions', {
            sessions: tCount(exported.sessionCount, 'sessionAcc'),
            tabs: tCount(exported.tabCount, 'tabNom'),
          })
        : t('error.copyClipboard'),
      ok ? 'success' : 'error',
      2400
    );
    return ok;
  }

  const filename = buildExportFilename('sessions', exported.extension);
  const ok = downloadTextFile(filename, exported.content, exported.mimeType);
  toast.show(
    ok
      ? t('toast.exportedSessions', {
          sessions: tCount(exported.sessionCount, 'sessionAcc'),
          filename,
        })
      : t('error.downloadExport'),
    ok ? 'success' : 'error',
    2600
  );
  return ok;
}

export function downloadAutoSnapshotExport(options: {
  snapshot: AutoSnapshot;
  format: Extract<SessionExportFormat, 'json' | 'urls'>;
  label?: string;
  toast: ToastController;
}): boolean {
  const { snapshot, format, label, toast } = options;
  const exported = formatAutoSnapshotExport({ snapshot, format, label });
  if (exported.sessionCount === 0 || exported.tabCount === 0) {
    toast.show(t('toast.snapshotExportError'), 'error', 2400);
    return false;
  }

  const filename = buildExportFilename('snapshot', exported.extension);
  const ok = downloadTextFile(filename, exported.content, exported.mimeType);
  toast.show(
    ok
      ? t('toast.snapshotExported', {
          tabs: tCount(exported.tabCount, 'tabNom'),
          filename,
        })
      : t('toast.snapshotExportError'),
    ok ? 'success' : 'error',
    2600
  );
  return ok;
}

export async function importSavedSessionsFromFile(
  file: File,
  toast: ToastController,
  options?: { onAfterChange?: () => void | Promise<void> }
): Promise<void> {
  if (file.size > MAX_IMPORT_FILE_BYTES) {
    toast.show(t('options.backup.fileTooLarge'), 'error', 3000);
    return;
  }

  let rawText: string;
  try {
    rawText = await file.text();
  } catch {
    toast.show(t('error.readFile'), 'error', 3000);
    return;
  }

  const parsed = parseSavedSessionsImport(rawText, {
    fallbackTitle: t('saved.defaultTitle'),
  });
  if (!parsed.ok) {
    toast.show(parsed.error, 'error', 3600);
    return;
  }

  let res: ImportSavedSessionsResult;
  try {
    res = await sendExtensionMessage<ImportSavedSessionsResult>({
      type: 'IMPORT_SAVED_SESSIONS',
      sessions: parsed.sessions,
      preserveIds: parsed.preserveIds,
    });
  } catch (err) {
    toast.show(err instanceof Error ? err.message : t('error.importSessions'), 'error');
    return;
  }

  if (res.importedCount === 0) {
    if (res.skippedDuplicateCount > 0) {
      toast.show(t('toast.importAllDuplicates'), 'info', 2800);
    } else if (res.truncatedSessionCount > 0) {
      toast.show(t('toast.importLimitReached', { max: MAX_SAVED_SESSIONS }), 'info', 3000);
    } else {
      toast.show(t('export.sessionsError.noValidUrls'), 'info', 2600);
    }
    return;
  }

  let message = t('toast.importedSessions', {
    sessions: tCount(res.importedCount, 'sessionAcc'),
    tabs: tCount(res.importedTabCount, 'tabNom'),
  });
  if (res.skippedDuplicateCount > 0) {
    message = t('toast.importSkippedSuffix', {
      base: message,
      count: tCount(res.skippedDuplicateCount, 'duplicate'),
    });
  }
  if (parsed.skippedLines > 0) {
    message = t('toast.importSkippedSuffix', {
      base: message,
      count: tCount(parsed.skippedLines, 'line'),
    });
  }
  if (res.truncatedSessionCount > 0) {
    message = t('toast.importTruncatedSuffix', {
      base: message,
      max: MAX_SAVED_SESSIONS,
    });
  }

  await options?.onAfterChange?.();

  const importedIds = res.importedSessionIds;
  toast.show(message, 'success', {
    durationMs: 6500,
    action: {
      label: t('common.undo'),
      icon: 'undo',
      onClick: async () => {
        try {
          const undone = await sendExtensionMessage<{ deletedCount: number }>({
            type: 'DELETE_SAVED_SESSIONS',
            sessionIds: importedIds,
          });
          await options?.onAfterChange?.();
          toast.show(
            t('toast.undoneImport', { count: tCount(undone.deletedCount, 'savedSessionGen') }),
            'info',
            2200
          );
        } catch (err) {
          toast.show(err instanceof Error ? err.message : t('error.undoImport'), 'error');
        }
      },
    },
  });
}
