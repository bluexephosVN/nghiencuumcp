import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { errorResponse } from '../safety.js';
import { ToolError } from '../errors.js';
import { formatBytes } from '../platform/base.js';
import { SCREENSHOT_FORMATS, screenshotExtension, type ScreenshotFormat } from '../platform/types.js';
import { MAX_IMAGE_SIZE, detectImageMime, imageDimensions, type ImageMime } from '../image.js';
import { runOptions, type ToolContext } from '../context.js';

const MIME_OF: Record<ScreenshotFormat, ImageMime> = { png: 'image/png', jpeg: 'image/jpeg' };

/** Screenshot format implied by a file name, if any. */
function formatOfPath(file: string): ScreenshotFormat | undefined {
  const lower = file.toLowerCase();
  if (lower.endsWith('.png')) return 'png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'jpeg';
  return undefined;
}

export function registerScreenshotTools(server: McpServer, ctx: ToolContext): void {
  const { resolveWritePath } = ctx.sandbox;

  // ─── screenshot ──────────────────────────────────────────
  server.tool(
    'screenshot',
    'Take a screenshot of the whole screen (all monitors) of the machine the server runs on and return it as an image the model can see. The capture goes to a temporary file that is deleted right after; pass `path` to also keep a copy. Needs a logged-in desktop session (on WSL it captures the Windows desktop). Returns an error with a hint when no capture tool or display is available.',
    {
      path: z
        .string()
        .optional()
        .describe('Absolute path to save a copy (.png, .jpg or .jpeg), inside the allowed roots. Omit to keep nothing on disk.'),
      format: z
        .enum(SCREENSHOT_FORMATS)
        .optional()
        .describe("Image format (default 'png', or taken from the extension of `path`). Use 'jpeg' for a smaller image."),
      return_image: z
        .boolean()
        .optional()
        .default(true)
        .describe('Return the image to the model (default true). Set false to only save the file (requires `path`).'),
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async ({ path: savePath, format: requestedFormat, return_image }) => {
      let tempDir: string | undefined;
      try {
        if (!ctx.config.screenshotEnabled) {
          throw new ToolError(
            'DISABLED',
            'Screenshots are disabled. Set MCP_ENABLE_SCREENSHOT=true (or pass --enable-screenshot) to enable.',
            { platform: ctx.adapter.kind }
          );
        }
        if (!return_image && !savePath) {
          throw new ToolError('INVALID_ARGUMENT', 'return_image=false needs a `path` to save the screenshot to');
        }

        // Decide the format and validate the destination before touching the screen
        let format: ScreenshotFormat = requestedFormat ?? 'png';
        let destination: string | undefined;
        if (savePath) {
          const fromPath = formatOfPath(savePath);
          if (!fromPath) {
            throw new ToolError('INVALID_ARGUMENT', `Unsupported screenshot file name '${savePath}'. Use a .png, .jpg or .jpeg extension.`);
          }
          if (requestedFormat && requestedFormat !== fromPath) {
            throw new ToolError('INVALID_ARGUMENT', `format '${requestedFormat}' does not match the extension of '${savePath}'`);
          }
          format = fromPath;
          destination = await resolveWritePath(savePath);
        }

        const { adapter } = ctx;
        const probe = adapter.path.join(adapter.info.tmpDir, `screenshot.${screenshotExtension(format)}`);
        adapter.planScreenshot(format, probe); // fail early (DEPENDENCY_MISSING) before creating anything

        tempDir = await mkdtemp(adapter.path.join(adapter.info.tmpDir, 'mcp-screenshot-'));
        const tempFile = adapter.path.join(tempDir, `screenshot.${screenshotExtension(format)}`);
        const { backend } = await adapter.captureScreen(format, tempFile, runOptions(ctx));

        const data = await readFile(tempFile);
        const mimeType = detectImageMime(data);
        if (mimeType !== MIME_OF[format]) {
          throw new ToolError('COMMAND_FAILED', `${backend} produced a file that is not a valid ${format} image`, {
            platform: adapter.kind,
            backend,
          });
        }

        if (destination) {
          await mkdir(adapter.path.dirname(destination), { recursive: true });
          // Not copyFile: it would carry over the temp file's mode (0777 when it came through
          // a Windows drive on WSL); screenshots can be sensitive, so owner-only on POSIX
          await writeFile(destination, data, { mode: 0o600 });
        }

        const size = imageDimensions(data);
        const summary =
          `Screenshot captured (${format}${size ? `, ${size.width}x${size.height}` : ''}, ${formatBytes(data.length)}, via ${backend}). ` +
          (destination ? `Saved to: ${destination}` : 'No file kept (temporary file deleted).');

        if (!return_image) return { content: [{ type: 'text' as const, text: summary }] };
        if (data.length > MAX_IMAGE_SIZE) {
          if (destination) {
            return {
              content: [
                {
                  type: 'text' as const,
                  text: `${summary}\nThe image is above the ${formatBytes(MAX_IMAGE_SIZE)} limit for returning it, so it was not attached. Retry with format='jpeg' for a smaller image.`,
                },
              ],
            };
          }
          throw new ToolError(
            'INVALID_ARGUMENT',
            `Screenshot is too large to return (${formatBytes(data.length)}, max ${formatBytes(MAX_IMAGE_SIZE)}).`,
            { hint: "Retry with format='jpeg'." }
          );
        }
        return {
          content: [
            { type: 'text' as const, text: summary },
            { type: 'image' as const, data: data.toString('base64'), mimeType },
          ],
        };
      } catch (err) {
        return errorResponse(err);
      } finally {
        if (tempDir) await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
      }
    }
  );
}
