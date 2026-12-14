import { PosixAdapter } from './posix.js';
import type { ScreenshotBackend } from './base.js';
import type { CommandSpec, PlatformKind, ScreenshotFormat } from './types.js';

/** Native Linux (any distro). zip support falls back to python3 or bsdtar if zip/unzip are absent. */
export class LinuxAdapter extends PosixAdapter {
  readonly kind: PlatformKind = 'linux';

  // ─── Screenshots ──────────────────────────────────────────

  private get waylandSession(): boolean {
    return Boolean(this.env.WAYLAND_DISPLAY);
  }

  private get x11Session(): boolean {
    return Boolean(this.env.DISPLAY);
  }

  /** A backend running `exe args(output)`; `formats` limits what it can write. */
  private cliBackend(
    exe: string,
    args: (format: ScreenshotFormat, output: string) => string[],
    formats: readonly ScreenshotFormat[] = ['png', 'jpeg']
  ): ScreenshotBackend {
    return {
      name: exe,
      plan: (format, output): CommandSpec | null => {
        const file = formats.includes(format) ? this.findExecutable(exe) : undefined;
        return file ? { file, args: args(format, output) } : null;
      },
    };
  }

  protected screenshotBackends(): ScreenshotBackend[] {
    // Wayland compositors do not let X11 tools see the screen (they capture black or
    // only XWayland windows), so only Wayland-capable tools are used there.
    const gnomeScreenshot = this.cliBackend('gnome-screenshot', (_f, out) => ['-f', out], ['png']);
    const spectacle = this.cliBackend('spectacle', (_f, out) => ['-b', '-n', '-f', '-o', out], ['png']);
    if (this.waylandSession) {
      return [this.cliBackend('grim', (f, out) => ['-t', f, out]), gnomeScreenshot, spectacle];
    }
    if (this.x11Session) {
      return [
        this.cliBackend('maim', (f, out) => ['-f', f === 'jpeg' ? 'jpg' : 'png', out]),
        // scrot, ImageMagick and friends pick the format from the file extension
        this.cliBackend('scrot', (_f, out) => [out]),
        this.cliBackend('import', (_f, out) => ['-window', 'root', out]),
        gnomeScreenshot,
        spectacle,
      ];
    }
    return [];
  }

  protected screenshotInstallHint(): string {
    if (!this.waylandSession && !this.x11Session) {
      return 'No graphical session: neither DISPLAY nor WAYLAND_DISPLAY is set for the server process (headless host, SSH, or a service). Start the server from the desktop session, or set DISPLAY=:0 (X11) / WAYLAND_DISPLAY plus XDG_RUNTIME_DIR (Wayland) in its environment.';
    }
    return this.waylandSession
      ? 'Install a Wayland screenshot tool: grim (wlroots/Sway/Hyprland), gnome-screenshot (GNOME) or spectacle (KDE)'
      : 'Install an X11 screenshot tool: maim, scrot, imagemagick (import) or gnome-screenshot';
  }

  protected screenshotFailureHint(): string {
    return 'The server must run in the logged-in desktop session (with DISPLAY / WAYLAND_DISPLAY and, on Wayland, XDG_RUNTIME_DIR set); GNOME Wayland also needs gnome-screenshot rather than X11 tools.';
  }
}
