import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as hostPath from 'node:path';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { cleanPowerShellStderr, decodePowerShell } from '../src/platform/base.js';
import type { AdapterOptions, CommandSpec, RunResult } from '../src/platform/types.js';
import { ToolError } from '../src/errors.js';
import { connect, fakeAdapter, makeContext } from './helpers.js';

const PNG_1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
);
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);

const ok = (stdout = ''): RunResult => ({ stdout, stderr: '', exitCode: 0, signal: null, timedOut: false });

function expectToolError(fn: () => unknown, code: string): ToolError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(ToolError);
    expect((err as ToolError).code).toBe(code);
    return err as ToolError;
  }
  throw new Error(`expected ToolError ${code}`);
}

const exes = (...names: string[]): AdapterOptions['findExecutable'] => (n) => (names.includes(n) ? `/usr/bin/${n}` : undefined);

describe('planScreenshot per platform', () => {
  it('Linux X11 prefers maim, then scrot / import / gnome-screenshot / spectacle', () => {
    const env = { DISPLAY: ':0' };
    const all = fakeAdapter('linux', { env, findExecutable: exes('maim', 'scrot', 'import', 'gnome-screenshot', 'spectacle') });
    expect(all.planScreenshot('png', '/tmp/a.png')).toMatchObject({
      backend: 'maim',
      spec: { file: '/usr/bin/maim', args: ['-f', 'png', '/tmp/a.png'] },
    });
    expect(all.planScreenshot('jpeg', '/tmp/a.jpg').spec.args).toEqual(['-f', 'jpg', '/tmp/a.jpg']);

    expect(fakeAdapter('linux', { env, findExecutable: exes('scrot', 'import') }).planScreenshot('png', '/tmp/a.png').spec).toEqual({
      file: '/usr/bin/scrot',
      args: ['/tmp/a.png'],
    });
    expect(fakeAdapter('linux', { env, findExecutable: exes('import') }).planScreenshot('png', '/tmp/a.png').spec.args).toEqual([
      '-window',
      'root',
      '/tmp/a.png',
    ]);
  });

  it('png-only tools are skipped for jpeg', () => {
    const a = fakeAdapter('linux', { env: { DISPLAY: ':0' }, findExecutable: exes('gnome-screenshot') });
    expect(a.planScreenshot('png', '/tmp/a.png').backend).toBe('gnome-screenshot');
    expectToolError(() => a.planScreenshot('jpeg', '/tmp/a.jpg'), 'DEPENDENCY_MISSING');
  });

  it('Linux Wayland uses grim / gnome-screenshot / spectacle and never X11 tools', () => {
    const env = { DISPLAY: ':0', WAYLAND_DISPLAY: 'wayland-0' };
    const a = fakeAdapter('linux', { env, findExecutable: exes('grim', 'maim') });
    expect(a.planScreenshot('png', '/tmp/a.png').spec).toEqual({ file: '/usr/bin/grim', args: ['-t', 'png', '/tmp/a.png'] });
    expect(a.planScreenshot('jpeg', '/tmp/a.jpg').spec.args).toEqual(['-t', 'jpeg', '/tmp/a.jpg']);
    const onlyX11Tool = fakeAdapter('linux', { env, findExecutable: exes('maim', 'scrot') });
    expectToolError(() => onlyX11Tool.planScreenshot('png', '/tmp/a.png'), 'DEPENDENCY_MISSING');
    expect(fakeAdapter('linux', { env, findExecutable: exes('spectacle') }).planScreenshot('png', '/tmp/a.png').spec.args).toEqual([
      '-b',
      '-n',
      '-f',
      '-o',
      '/tmp/a.png',
    ]);
  });

  it('Linux without a display explains how to fix it', () => {
    const a = fakeAdapter('linux', { env: {}, findExecutable: exes('maim', 'grim') });
    const err = expectToolError(() => a.planScreenshot('png', '/tmp/a.png'), 'DEPENDENCY_MISSING');
    expect(String(err.details.hint)).toMatch(/DISPLAY/);
    expect(a.capabilities().screenshot).toBeNull();
  });

  it('macOS uses screencapture', () => {
    const a = fakeAdapter('macos', { findExecutable: (n) => (n === '/usr/sbin/screencapture' ? n : undefined) });
    expect(a.planScreenshot('png', '/tmp/a.png')).toMatchObject({
      backend: 'screencapture',
      spec: { file: '/usr/sbin/screencapture', args: ['-x', '-t', 'png', '/tmp/a.png'] },
    });
    expect(a.planScreenshot('jpeg', '/tmp/a.jpg').spec.args).toEqual(['-x', '-t', 'jpg', '/tmp/a.jpg']);
    expect(a.capabilities().screenshot).toBe('screencapture');
    expectToolError(() => fakeAdapter('macos').planScreenshot('png', '/tmp/a.png'), 'DEPENDENCY_MISSING');
  });

  it('Windows runs a DPI-aware PowerShell capture that writes the output path', () => {
    const ps = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
    const a = fakeAdapter('windows', {
      env: { SystemRoot: 'C:\\Windows' },
      findExecutable: (n) => (n === ps ? n : undefined),
    });
    const plan = a.planScreenshot('png', "C:\\Users\\a'lice\\Temp\\shot.png");
    expect(plan.backend).toBe('PowerShell CopyFromScreen');
    expect(plan.spec.file).toBe(ps);
    expect(plan.finish).toBeUndefined();
    const script = decodePowerShell(plan.spec.args[plan.spec.args.indexOf('-EncodedCommand') + 1]);
    expect(script).toContain('CopyFromScreen');
    expect(script).toContain('SetProcessDPIAware');
    expect(script).toContain('VirtualScreen');
    expect(script).toContain("$out = 'C:\\Users\\a''lice\\Temp\\shot.png'"); // quote escaped
    expect(script).toContain('ImageFormat]::Png');
    expect(script).toContain('WriteAllBytes($out');
    expect(script).not.toContain('Write-Output $out');
    const jpeg = decodePowerShell(
      a.planScreenshot('jpeg', 'C:\\x.jpg').spec.args[a.planScreenshot('jpeg', 'C:\\x.jpg').spec.args.indexOf('-EncodedCommand') + 1]
    );
    expect(jpeg).toContain('ImageFormat]::Jpeg');
    expectToolError(() => fakeAdapter('windows', { env: { SystemRoot: 'C:\\Windows' } }).planScreenshot('png', 'C:\\x.png'), 'DEPENDENCY_MISSING');
  });

  it('WSL captures the Windows desktop first, into the Windows temp folder', () => {
    const a = fakeAdapter('wsl', { env: { DISPLAY: ':0' }, findExecutable: exes('powershell.exe', 'maim') });
    const plan = a.planScreenshot('png', '/tmp/a.png');
    expect(plan.backend).toBe('PowerShell CopyFromScreen');
    expect(plan.finish).toBeTypeOf('function');
    const script = decodePowerShell(plan.spec.args[plan.spec.args.indexOf('-EncodedCommand') + 1]);
    expect(script).toContain('GetTempPath()');
    expect(script).toContain('Write-Output $out');
    expect(script).not.toContain('wsl.localhost'); // GDI+/UNC and distro-name pitfalls avoided
  });

  it('WSL finds powershell.exe by absolute path when PATH has no Windows folders (services)', () => {
    const ps = '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe';
    const a = fakeAdapter('wsl', { env: {}, findExecutable: (n) => (n === ps ? n : undefined) });
    const plan = a.planScreenshot('png', '/tmp/a.png');
    expect(plan.backend).toBe('PowerShell CopyFromScreen');
    expect(plan.spec.file).toBe(ps);
  });

  it('WSL falls back to Linux tools without Windows interop', () => {
    const a = fakeAdapter('wsl', { env: { DISPLAY: ':0' }, findExecutable: exes('maim') });
    expect(a.planScreenshot('png', '/tmp/a.png').backend).toBe('maim');
    const none = fakeAdapter('wsl', { env: {}, findExecutable: exes() });
    const err = expectToolError(() => none.planScreenshot('png', '/tmp/a.png'), 'DEPENDENCY_MISSING');
    expect(String(err.details.hint)).toMatch(/powershell\.exe/);
  });

  it('reports the usable backend in capabilities for every platform', () => {
    expect(fakeAdapter('wsl', { findExecutable: exes('powershell.exe') }).capabilities().screenshot).toBe('PowerShell CopyFromScreen');
    expect(fakeAdapter('linux', { env: { DISPLAY: ':0' }, findExecutable: exes('scrot') }).capabilities().screenshot).toBe('scrot');
  });
});

describe('WSL capture bookkeeping', () => {
  it('fails clearly if PowerShell does not report where it wrote the file', async () => {
    const a = fakeAdapter('wsl', { findExecutable: exes('powershell.exe'), run: async () => ok('') });
    await expect(a.captureScreen('png', join(tmpdir(), 'never-written.png'))).rejects.toMatchObject({ code: 'COMMAND_FAILED' });
  });
});

describe('cleanPowerShellStderr', () => {
  it('turns CLIXML errors into plain text', () => {
    const clixml =
      '#< CLIXML\r\n<Objs Version="1.1.0.1" xmlns="http://schemas.microsoft.com/powershell/2004/04">' +
      '<S S="Error">The handle is invalid._x000D__x000A_</S><S S="Error">At line:1 &lt;here&gt; &amp; more_x000D__x000A_</S></Objs>';
    expect(cleanPowerShellStderr(clixml)).toBe('The handle is invalid.\nAt line:1 <here> & more');
    expect(cleanPowerShellStderr('  plain error \n')).toBe('plain error');
  });
});

describe('screenshot tool', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'mcp-shot-')));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  /** A Linux adapter whose "scrot" writes `bytes` to the output path (the only argument). */
  function setup(
    bytes: Buffer | ((spec: CommandSpec) => RunResult | Buffer),
    config: Parameters<typeof makeContext>[1] = {},
    adapterOptions: AdapterOptions = {}
  ) {
    const outputs: string[] = [];
    const adapter = fakeAdapter('linux', {
      env: { DISPLAY: ':0' },
      findExecutable: exes('scrot'),
      run: async (spec) => {
        const out = spec.args[0];
        outputs.push(out);
        const produced = typeof bytes === 'function' ? bytes(spec) : bytes;
        if (Buffer.isBuffer(produced)) {
          writeFileSync(out, produced);
          return ok();
        }
        return produced;
      },
      ...adapterOptions,
    });
    if (process.platform === 'win32') {
      // The tool tests write to real host temp paths (`root` in os.tmpdir()),
      // while mocking Linux's scrot backend for deterministic capture commands.
      (adapter as { path: typeof hostPath }).path = hostPath;
      (adapter.info as { caseSensitivePaths: boolean }).caseSensitivePaths = false;
      (adapter.info as { tmpDir: string }).tmpDir = tmpdir();
    }
    return { ctx: makeContext(adapter, { allowedRoots: [root], ...config }), outputs };
  }

  it('returns the image and leaves no file behind when no path is given', async () => {
    const { ctx, outputs } = setup(PNG_1x1);
    const conn = await connect(ctx);
    try {
      const res = await conn.call('screenshot');
      expect(res.isError).toBeFalsy();
      const image = res.content.find((c) => c.type === 'image');
      expect(image).toMatchObject({ mimeType: 'image/png', data: PNG_1x1.toString('base64') });
      expect(res.text).toContain('png, 1x1');
      expect(res.text).toContain('No file kept');
      expect(res.text).toContain('via scrot');
      expect(outputs).toHaveLength(1);
      expect(existsSync(outputs[0])).toBe(false);
      expect(existsSync(dirname(outputs[0]))).toBe(false); // the temp directory is gone too
    } finally {
      await conn.close();
    }
  });

  it('saves a copy to `path` (creating folders) and still returns the image', async () => {
    const { ctx, outputs } = setup(PNG_1x1);
    const conn = await connect(ctx);
    try {
      const dest = join(root, 'new', 'dir', 'shot.png');
      const res = await conn.call('screenshot', { path: dest });
      expect(res.isError, res.text).toBeFalsy();
      expect(readFileSync(dest)).toEqual(PNG_1x1);
      if (process.platform !== 'win32') expect(statSync(dest).mode & 0o777).toBe(0o600);
      expect(res.text).toContain(`Saved to: ${dest}`);
      expect(res.content.some((c) => c.type === 'image')).toBe(true);
      expect(existsSync(dirname(outputs[0]))).toBe(false);
    } finally {
      await conn.close();
    }
  });

  it('return_image=false only saves the file; it needs a path', async () => {
    const { ctx } = setup(PNG_1x1);
    const conn = await connect(ctx);
    try {
      const dest = join(root, 'only-file.png');
      const res = await conn.call('screenshot', { path: dest, return_image: false });
      expect(res.isError).toBeFalsy();
      expect(res.content.every((c) => c.type === 'text')).toBe(true);
      expect(existsSync(dest)).toBe(true);

      const noPath = await conn.call('screenshot', { return_image: false });
      expect(noPath.structuredContent.error.code).toBe('INVALID_ARGUMENT');
    } finally {
      await conn.close();
    }
  });

  it('jpeg: from `format` or from the extension of `path`', async () => {
    const { ctx } = setup((spec) => (spec.args[0].endsWith('.jpg') ? JPEG_BYTES : PNG_1x1));
    const conn = await connect(ctx);
    try {
      const viaFormat = await conn.call('screenshot', { format: 'jpeg' });
      expect(viaFormat.content.find((c) => c.type === 'image')).toMatchObject({ mimeType: 'image/jpeg' });
      const dest = join(root, 'photo.jpeg');
      const viaPath = await conn.call('screenshot', { path: dest });
      expect(viaPath.content.find((c) => c.type === 'image')).toMatchObject({ mimeType: 'image/jpeg' });
      expect(readFileSync(dest)).toEqual(JPEG_BYTES);
    } finally {
      await conn.close();
    }
  });

  it('validates the destination before touching the screen', async () => {
    const { ctx, outputs } = setup(PNG_1x1);
    const conn = await connect(ctx);
    try {
      const badExt = await conn.call('screenshot', { path: join(root, 'shot.bmp') });
      expect(badExt.structuredContent.error.code).toBe('INVALID_ARGUMENT');
      const mismatch = await conn.call('screenshot', { path: join(root, 'shot.png'), format: 'jpeg' });
      expect(mismatch.structuredContent.error.code).toBe('INVALID_ARGUMENT');
      const outside = await conn.call('screenshot', { path: join(root, '..', 'escape.png') });
      expect(outside.structuredContent.error.code).toBe('ACCESS_DENIED');
      expect(outputs).toHaveLength(0);
    } finally {
      await conn.close();
    }
  });

  it('returns DISABLED when screenshots are turned off (the tool stays listed)', async () => {
    const { ctx, outputs } = setup(PNG_1x1, { screenshotEnabled: false });
    const conn = await connect(ctx);
    try {
      expect((await conn.client.listTools()).tools.map((t) => t.name)).toContain('screenshot');
      const res = await conn.call('screenshot');
      expect(res.isError).toBe(true);
      expect(res.structuredContent.error.code).toBe('DISABLED');
      expect(outputs).toHaveLength(0);
    } finally {
      await conn.close();
    }
  });

  it('reports a missing display / tool as DEPENDENCY_MISSING with a hint', async () => {
    const { ctx } = setup(PNG_1x1, {}, { env: {} });
    const conn = await connect(ctx);
    try {
      const res = await conn.call('screenshot');
      expect(res.structuredContent.error.code).toBe('DEPENDENCY_MISSING');
      expect(res.text).toMatch(/Hint: .*DISPLAY/);
    } finally {
      await conn.close();
    }
  });

  it('reports a failing capture command as COMMAND_FAILED and cleans up', async () => {
    const { ctx, outputs } = setup(() => ({ stdout: '', stderr: 'cannot open display', exitCode: 1, signal: null, timedOut: false }));
    const conn = await connect(ctx);
    try {
      const res = await conn.call('screenshot');
      expect(res.structuredContent.error).toMatchObject({ code: 'COMMAND_FAILED', backend: 'scrot' });
      expect(res.text).toContain('cannot open display');
      expect(existsSync(dirname(outputs[0]))).toBe(false);
    } finally {
      await conn.close();
    }
  });

  it('rejects a capture command that exits 0 without producing a file, or a non-image', async () => {
    const empty = setup(() => ok());
    const c1 = await connect(empty.ctx);
    const noFile = await c1.call('screenshot');
    expect(noFile.structuredContent.error.code).toBe('COMMAND_FAILED');
    await c1.close();

    const junk = setup(Buffer.from('this is not an image'));
    const c2 = await connect(junk.ctx);
    const notImage = await c2.call('screenshot');
    expect(notImage.structuredContent.error.code).toBe('COMMAND_FAILED');
    expect(notImage.text).toMatch(/not a valid png/);
    await c2.close();
  });

  it('refuses to return an image above 5 MB; with a path it is still saved', async () => {
    const big = Buffer.alloc(5 * 1024 * 1024 + 1);
    PNG_SIGNATURE.copy(big);
    const { ctx } = setup(big);
    const conn = await connect(ctx);
    try {
      const tooBig = await conn.call('screenshot');
      expect(tooBig.structuredContent.error.code).toBe('INVALID_ARGUMENT');
      expect(tooBig.text).toMatch(/jpeg/);

      const dest = join(root, 'big.png');
      const saved = await conn.call('screenshot', { path: dest });
      expect(saved.isError).toBeFalsy();
      expect(saved.content.every((c) => c.type === 'text')).toBe(true);
      expect(saved.text).toMatch(/above the 5 MB limit/);
      expect(statSync(dest).size).toBe(big.length);
    } finally {
      await conn.close();
    }
  });
});
