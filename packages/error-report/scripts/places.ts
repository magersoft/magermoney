import { SourceMap, type SourceMapPayload } from 'node:module';
import { dirname, relative, resolve } from 'node:path';
import { parseEnv } from 'node:util';

/** A place in the code as it was built, as a report names it. */
export interface Place {
  file: string;
  line?: number | undefined;
  column?: number | undefined;
}

interface Event {
  release?: string;
  environment?: string;
  exception?: {
    values?: {
      stacktrace?: { frames?: { filename?: string; lineno?: number; colno?: number }[] };
    }[];
  };
}

const nameOf = (address: string) => address.replace(/^app:\/\/\//, '');

/** Out of an event in JSON, or of any text with places in it. The innermost first. */
export function placesIn(text: string): {
  release?: string | undefined;
  environment?: string | undefined;
  places: Place[];
} {
  let event: Event | undefined;
  try {
    event = JSON.parse(text) as Event;
  } catch {
    /* Not an event, so a stack somebody has copied. */
  }
  if (event) {
    const frames = event.exception?.values?.flatMap((value) => value.stacktrace?.frames ?? []);
    return {
      release: event.release,
      environment: event.environment,
      places: (frames ?? [])
        .flatMap(({ filename, lineno, colno }) =>
          filename ? [{ file: nameOf(filename), line: lineno, column: colno }] : [],
        )
        .reverse(),
    };
  }
  return {
    places: [...text.matchAll(/((?:assets\/)?[\w.-]+\.m?js):(\d+):(\d+)/g)].map(
      ([, file, line, column]) => ({
        file: file!,
        line: Number(line),
        column: Number(column),
      }),
    ),
  };
}

/** Of the values of a deployment those the web build reads. The rest of its file is secrets. */
export const buildValues = (file: string): NodeJS.Dict<string> =>
  Object.fromEntries(Object.entries(parseEnv(file)).filter(([name]) => name.startsWith('VITE_')));

export interface Source {
  /** From the root of the repository. */
  file: string;
  line: number;
  column: number;
  code: string;
}

/** `at` is where the built file lies, `root` the copy of the repository it was built in. */
export function sourceOf(
  payload: SourceMapPayload | Omit<SourceMapPayload, 'sourceRoot'>,
  at: string,
  root: string,
  { line, column }: Place,
): Source | undefined {
  if (!line || !column) return undefined;
  // A report counts from one, a map from zero.
  const entry = new SourceMap(payload as SourceMapPayload).findEntry(line - 1, column - 1);
  if (!('originalSource' in entry) || !entry.originalSource) return undefined;
  const content = payload.sourcesContent[payload.sources.indexOf(entry.originalSource)];
  return {
    file: relative(root, resolve(dirname(at), entry.originalSource)),
    line: entry.originalLine + 1,
    column: entry.originalColumn + 1,
    code: content?.split('\n')[entry.originalLine]?.trim() ?? '',
  };
}
