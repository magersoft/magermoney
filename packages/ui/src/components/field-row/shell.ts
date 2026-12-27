import type { HTMLAttributes } from 'vue';
import { cn } from '../../lib/utils';

/**
 * The look every field of a form shares, whatever is inside it. Kept as classes
 * rather than only as a component because two of the fields are reka comboboxes
 * whose anchor has to be the shell itself.
 *
 * - The edge is `line-strong`, not the hairline the cards use: it is what shows
 *   that this is a place to write, so it owes 3:1 on the page and on a sheet
 *   alike (`test/field-contrast.test.ts`). One edge also lets one fill serve
 *   both — a field told apart by its fill needed a different fill on each.
 * - An error turns the edge `destructive`. The words are the field's own job.
 * - A locked field sinks instead of fading: its hint says why it is locked, and
 *   half-transparent words are the one thing that cannot be read.
 * - The side padding is in `px`: at 200 % text it is the words that need the room.
 */
export const fieldShell = (
  state: { error?: string | undefined; disabled?: boolean | undefined; focus?: 'within' | 'self' },
  extra?: HTMLAttributes['class'],
) =>
  cn(
    'border-input bg-surface text-ink flex min-h-14 w-full items-center gap-3 rounded-lg border px-[12px] py-2 text-left outline-offset-[-1px]',
    state.focus === 'self'
      ? 'focus-visible:outline-ring focus-visible:outline-2'
      : 'focus-within:outline-ring focus-within:outline-2',
    state.error && 'border-destructive',
    state.disabled && 'bg-surface-sunken',
    extra,
  );

/**
 * What a control wears inside the shell: nothing of its own. 16px, because a
 * phone zooms the whole page to a field written smaller than that. A disabled
 * input keeps its colour — Safari would fade it by itself.
 */
export const FIELD_CONTROL =
  'text-ink placeholder:text-muted-foreground w-full min-w-0 border-0 bg-transparent p-0 text-base font-medium outline-none placeholder:font-normal disabled:opacity-100 disabled:[-webkit-text-fill-color:currentColor]';

/** What a field hands the control it stands around. Absent means absent, never `undefined`. */
export interface FieldControl {
  id: string;
  disabled?: true;
  'aria-required'?: 'true';
  'aria-invalid'?: 'true';
  'aria-describedby'?: string;
}
