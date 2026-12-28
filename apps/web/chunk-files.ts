import type { Plugin } from 'vite';

/**
 * Record the final URLs without creating any preload. A sheet that never
 * answers has no error URL to retry, and warming tabs with import() would
 * permanently cache a failure in WebKit. Neither path should parse JS text.
 */
export const chunkFiles = (): Plugin => ({
  name: 'chunk-files',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler(_, { bundle }) {
      const chunks = Object.values(bundle ?? {}).filter((part) => part.type === 'chunk');
      function file(source: string) {
        const chunk = chunks.find((part) =>
          Object.keys(part.modules).some((id) => id.split('?')[0]?.endsWith('/' + source)),
        );
        if (!chunk || chunk.isEntry) throw new Error('Expected a lazy chunk for ' + source);
        return '/' + chunk.fileName;
      }
      const meta = (name: string, content: string) => ({ tag: 'meta', attrs: { name, content } });
      const tabs = ['AccountsScreen', 'PlanPage', 'SavingsPage'].map((name) => file(name + '.vue'));
      return [
        meta('tab-files', tabs.join(' ')),
        ...['TransferSheet', 'ExpenseSheet', 'InflowSheet'].map((name) =>
          meta('sheet-' + name, file(name + '.vue')),
        ),
        meta('sheet-UnsavedSheet', file('unsaved/ui/sheets.ts')),
        meta('sheet-ChangedQuestion', file('forms/changed-question.ts')),
        meta('sheet-DeleteDialog', file('forms/delete-dialog.ts')),
      ];
    },
  },
});
