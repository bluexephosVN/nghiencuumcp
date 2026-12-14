import { createReadStream } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';

/**
 * Line-oriented view of a text file shared by the read/edit tools, so every
 * tool agrees on what a "line" is: LF and CRLF both end a line, a trailing
 * newline terminates the last line (it does not start an empty one) and a
 * UTF-8 BOM is not part of line 1.
 */
export interface SplitText {
  bom: string;
  lines: string[];
  eol: '\r\n' | '\n';
  trailingEol: boolean;
}

export function splitText(text: string): SplitText {
  const bom = text.startsWith('﻿') ? '﻿' : '';
  const body = bom ? text.slice(1) : text;
  const eol = body.includes('\r\n') ? '\r\n' : '\n';
  if (body === '') return { bom, lines: [], eol, trailingEol: false };
  const lines = body.split(/\r?\n/);
  const trailingEol = lines[lines.length - 1] === '';
  if (trailingEol) lines.pop();
  return { bom, lines, eol, trailingEol };
}

/** Inverse of splitText (line endings normalized to the file's dominant style). */
export function joinText(t: SplitText): string {
  if (!t.lines.length) return t.bom;
  return t.bom + t.lines.join(t.eol) + (t.trailingEol ? t.eol : '');
}

/**
 * Stream a UTF-8 file line by line (same semantics as splitText) without
 * loading it into memory. Returns the total number of lines.
 */
export async function forEachLine(
  path: string,
  onLine: (line: string, index: number) => void,
  /**
   * Only lines with index < wanted are decoded and passed to onLine; the rest
   * are just counted on the raw bytes (much faster for head/ranged reads of
   * big files). The returned total is the same either way.
   */
  wanted = Infinity
): Promise<number> {
  let rest = '';
  let index = 0;
  let first = true;
  const emit = (line: string) => {
    if (first) {
      first = false;
      if (line.startsWith('﻿')) line = line.slice(1);
    }
    onLine(line, index++);
  };
  const decoder = new StringDecoder('utf-8');
  let counting = false;
  /** Length of the line in progress while counting (only "is it empty" matters). */
  let tail = 0;
  for await (const chunk of createReadStream(path) as AsyncIterable<Buffer>) {
    if (counting) {
      let pos = 0;
      for (let nl = chunk.indexOf(10); nl !== -1; nl = chunk.indexOf(10, pos)) {
        index++;
        tail = 0;
        pos = nl + 1;
      }
      tail += chunk.length - pos;
      continue;
    }
    const parts = (rest + decoder.write(chunk)).split('\n');
    rest = parts.pop()!;
    for (const part of parts) emit(part.endsWith('\r') ? part.slice(0, -1) : part);
    // `first` is false once a line was emitted, so the BOM is already handled
    if (index >= wanted && !first) {
      counting = true;
      tail = rest.length + decoder.end().length;
    }
  }
  if (counting) return tail > 0 ? index + 1 : index;
  rest += decoder.end();
  if (first && rest.startsWith('﻿')) rest = rest.slice(1);
  if (rest !== '') emit(rest);
  return index;
}

/** Number of lines in a file, with the same semantics as splitText, counted on raw bytes. */
export async function countLines(path: string): Promise<number> {
  let lines = 0;
  let tail = 0;
  let head: Buffer | undefined;
  for await (const chunk of createReadStream(path) as AsyncIterable<Buffer>) {
    head ??= chunk.subarray(0, 3);
    let pos = 0;
    for (let nl = chunk.indexOf(10); nl !== -1; nl = chunk.indexOf(10, pos)) {
      lines++;
      tail = 0;
      pos = nl + 1;
    }
    tail += chunk.length - pos;
  }
  // A file holding only a UTF-8 BOM has no lines
  if (lines === 0 && tail === 3 && head?.equals(UTF8_BOM)) return 0;
  return tail > 0 ? lines + 1 : lines;
}

const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);

export function numbered(lines: string[], firstLineNumber: number): string {
  return lines.map((line, i) => `${String(firstLineNumber + i).padStart(5)} | ${line}`).join('\n');
}
