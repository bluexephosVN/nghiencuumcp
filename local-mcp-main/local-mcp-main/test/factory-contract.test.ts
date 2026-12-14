import { describe, expect, it } from 'vitest';
import {
  createPlatformAdapter,
  LinuxAdapter,
  MacOSAdapter,
  PLATFORM_KINDS,
  WindowsAdapter,
  WSLAdapter,
} from '../src/platform/index.js';
import { buildInstructions } from '../src/server.js';
import { connect, fakeAdapter, makeContext, platformInfo } from './helpers.js';

describe('createPlatformAdapter factory', () => {
  const expected = { macos: MacOSAdapter, linux: LinuxAdapter, wsl: WSLAdapter, windows: WindowsAdapter };

  for (const kind of PLATFORM_KINDS) {
    it(`returns ${expected[kind].name} for ${kind}`, () => {
      const adapter = createPlatformAdapter(platformInfo(kind));
      expect(adapter).toBeInstanceOf(expected[kind]);
      expect(adapter.kind).toBe(kind);
      expect(adapter.info.kind).toBe(kind);
    });
  }

  it('WSLAdapter extends LinuxAdapter', () => {
    expect(createPlatformAdapter(platformInfo('wsl'))).toBeInstanceOf(LinuxAdapter);
  });

  it('uses win32 path semantics only on Windows', () => {
    expect(createPlatformAdapter(platformInfo('windows')).path.sep).toBe('\\');
    expect(createPlatformAdapter(platformInfo('wsl')).path.sep).toBe('/');
  });

  it('auto-detects the current host', () => {
    const adapter = createPlatformAdapter();
    if (process.env.WSL_DISTRO_NAME) expect(adapter).toBeInstanceOf(WSLAdapter);
    else if (process.platform === 'linux') expect(adapter).toBeInstanceOf(LinuxAdapter);
  });
});

async function toolListFor(kind: (typeof PLATFORM_KINDS)[number], shellEnabled = true) {
  const adapter = fakeAdapter(kind);
  const conn = await connect(makeContext(adapter, { shellEnabled }));
  try {
    const { tools } = await conn.client.listTools();
    return tools
      .map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } finally {
    await conn.close();
  }
}

const HOST_AWARE_DESCRIPTION_TOOLS = new Set(['get_platform_info', 'run_command']);

const stripHostDescriptions = (list: Awaited<ReturnType<typeof toolListFor>>) =>
  list.map((t) => ({
    name: t.name,
    inputSchema: t.inputSchema,
    ...(HOST_AWARE_DESCRIPTION_TOOLS.has(t.name) ? {} : { description: t.description }),
  }));

describe('unified tool contract', () => {
  it('exposes identical tool names, schemas and static descriptions on every platform', async () => {
    const lists = await Promise.all(PLATFORM_KINDS.map((k) => toolListFor(k)));
    const baseline = stripHostDescriptions(lists[0]);
    for (let i = 1; i < lists.length; i++) {
      expect(stripHostDescriptions(lists[i]), `${PLATFORM_KINDS[i]} vs ${PLATFORM_KINDS[0]}`).toEqual(baseline);
    }
    expect(lists[0]).toMatchSnapshot();
  });

  it('embeds host OS summary in get_platform_info and run_command descriptions for every platform', async () => {
    for (const kind of PLATFORM_KINDS) {
      const info = platformInfo(kind);
      const list = await toolListFor(kind);
      const byName = new Map(list.map((t) => [t.name, t]));
      expect(byName.get('get_platform_info')?.description).toContain(`Host: ${kind}`);
      expect(byName.get('get_platform_info')?.description).toContain(`defaultShell: ${info.defaultShell}`);
      expect(byName.get('run_command')?.description).toContain(`(${kind}:`);
      expect(byName.get('run_command')?.description).toContain(`Default shell here: '${info.defaultShell}'`);
    }
  });

  it('does not change tool names or schemas when shell execution is disabled', async () => {
    const disabledLinux = await toolListFor('linux', false);
    const enabledWindows = await toolListFor('windows', true);
    expect(stripHostDescriptions(disabledLinux)).toEqual(stripHostDescriptions(enabledWindows));
    expect(disabledLinux.find((t) => t.name === 'run_command')?.description).toContain('currently disabled');
  });

  it('contains the expected tools', async () => {
    const names = (await toolListFor('linux')).map((t) => t.name);
    expect(names).toEqual(
      [
        'append_to_file', 'chmod', 'copy', 'create_archive', 'create_directory', 'create_symlink', 'delete',
        'diff_files', 'directory_tree', 'disk_usage', 'exists', 'extract_archive', 'file_checksum', 'file_info',
        'find_files', 'get_env_var', 'get_platform_info', 'grep', 'head_file', 'insert_lines', 'list_archive',
        'list_directory', 'move', 'patch_file', 'read_file', 'read_image', 'read_multiple_files', 'read_symlink', 'replace_lines',
        'run_command', 'screenshot', 'system_info', 'tail_file', 'write_file',
      ].sort()
    );
  });

  it('puts the platform into the server instructions', async () => {
    for (const kind of PLATFORM_KINDS) {
      const ctx = makeContext(fakeAdapter(kind));
      expect(buildInstructions(ctx)).toContain(`Host platform: ${kind}`);
      const conn = await connect(ctx);
      expect(conn.client.getInstructions()).toContain(`Host platform: ${kind}`);
      await conn.close();
    }
  });

  it('returns a structured error instead of hiding unsupported operations', async () => {
    // Linux adapter with no executables at all: zip creation is impossible
    const conn = await connect(makeContext(fakeAdapter('linux'), { allowedRoots: ['/'] }));
    try {
      const res = await conn.call('run_command', { command: 'dir', shell: 'cmd' });
      expect(res.isError).toBe(true);
      expect(res.structuredContent.error.code).toBe('UNSUPPORTED_ON_PLATFORM');
      expect(res.text).toMatch(/^Error \[UNSUPPORTED_ON_PLATFORM\]/);
    } finally {
      await conn.close();
    }
  });

  it('returns DISABLED when the shell is turned off', async () => {
    const conn = await connect(makeContext(fakeAdapter('windows'), { shellEnabled: false }));
    try {
      const res = await conn.call('run_command', { command: 'echo hi' });
      expect(res.isError).toBe(true);
      expect(res.structuredContent.error.code).toBe('DISABLED');
    } finally {
      await conn.close();
    }
  });
});
