import { PosixAdapter } from './posix.js';
import type { ArchiveBackend, ScreenshotBackend } from './base.js';
import type { ArchiveFormat, ArchiveOperation, PlatformKind } from './types.js';

/**
 * macOS. Ships zip/unzip and a libarchive-based `tar` (bsdtar), so zip is
 * created with zip first (`tar --format zip` as a fallback) and read with tar.
 */
export class MacOSAdapter extends PosixAdapter {
  readonly kind: PlatformKind = 'macos';
  protected utf8Locale = 'en_US.UTF-8';

  protected archiveBackends(format: ArchiveFormat, op: ArchiveOperation): ArchiveBackend[] {
    if (format === 'tar.gz') return [this.tarBackend(), this.builtinArchiveBackend(format)];
    // Reading: the system libarchive tar honours the UTF-8 name flag (unzip does not)
    return op === 'create'
      ? [this.zipUnzipBackend(), this.bsdtarZipBackend('tar'), this.pythonZipBackend(), this.builtinArchiveBackend(format)]
      : [this.bsdtarZipBackend('tar'), this.zipUnzipBackend(), this.pythonZipBackend(), this.builtinArchiveBackend(format)];
  }

  protected archiveInstallHint(format: ArchiveFormat): string {
    return format === 'zip' ? 'zip/unzip normally ship with macOS; check PATH' : 'tar normally ships with macOS; check PATH';
  }

  // ─── Screenshots ──────────────────────────────────────────

  protected screenshotBackends(): ScreenshotBackend[] {
    return [
      {
        name: 'screencapture',
        plan: (format, output) => {
          const exe = this.findExecutable('/usr/sbin/screencapture') ?? this.findExecutable('screencapture');
          // -x: no shutter sound; -t: image format; captures every display into one file
          return exe ? { file: exe, args: ['-x', '-t', format === 'jpeg' ? 'jpg' : 'png', output] } : null;
        },
      },
    ];
  }

  protected screenshotInstallHint(): string {
    return 'screencapture ships with macOS (/usr/sbin/screencapture); check PATH';
  }

  protected screenshotFailureHint(): string {
    return 'Grant Screen Recording permission to the app that started the server (System Settings → Privacy & Security → Screen Recording) and restart it; the server must run in a logged-in desktop session.';
  }
}
