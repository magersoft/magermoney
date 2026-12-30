import type { VariantProps } from 'class-variance-authority';
import { cva } from 'class-variance-authority';

export { default as Button } from './Button.vue';

/*
 * Keyboard focus is a 2px outline standing 2px off the button. The gap is
 * transparent, so the outline is read against the surface on both its sides
 * and never against the button's own fill: one ring colour then clears 3:1 on
 * the blue button and the grey one alike, where a ring flush against the blue
 * button in the same blue read 1.03:1. `outline-none` sets the style to none,
 * so `focus-visible:outline-solid` has to come with the width or nothing is
 * drawn. `test/button-contrast.test.ts` composites every variant.
 *
 * `data-pending` is the press that is being answered: the surface of a finger still on
 * it, from the same moment. Once the words of the wait are drawn over the label, the
 * label is not: its letters are painted with nothing, and keep their room and colour.
 * On a ghost button that surface is new under the label, and a blue word on it read
 * 4.1:1, so the words of the wait take a quarter of ink.
 */
export const buttonVariants = cva(
  'focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/30 aria-invalid:border-destructive rounded-lg border border-transparent bg-clip-padding text-sm font-medium aria-invalid:ring-3 active:not-aria-[haspopup]:translate-y-px [&_svg:not([class*=size-])]:size-4 group/button inline-flex shrink-0 items-center justify-center whitespace-nowrap transition-all outline-none select-none disabled:pointer-events-none disabled:opacity-50 data-pending:cursor-progress data-[pending-look=words]:[-webkit-text-fill-color:transparent] data-[pending-look=words]:[&>*:not([data-slot=button-pending])]:opacity-0 [&_[data-slot=button-pending]]:[-webkit-text-fill-color:currentcolor] [&_svg]:pointer-events-none [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default:
          'bg-primary text-primary-foreground [a]:hover:bg-primary/80 data-pending:shadow-[inset_0_0_0_999px_rgb(0_0_0/0.12)]',
        outline:
          'border-border bg-background data-pending:bg-muted dark:data-pending:bg-input/50 hover:bg-muted hover:text-foreground dark:bg-input/30 dark:border-input dark:hover:bg-input/50 aria-expanded:bg-muted aria-expanded:text-foreground',
        secondary:
          'bg-secondary text-secondary-foreground data-pending:bg-secondary/80 hover:bg-secondary/80 aria-expanded:bg-secondary aria-expanded:text-secondary-foreground',
        ghost:
          '[&_[data-slot=button-pending]]:text-[color-mix(in_oklab,currentcolor_75%,var(--foreground))] data-pending:bg-muted dark:data-pending:bg-muted/50 hover:bg-muted hover:text-foreground dark:hover:bg-muted/50 aria-expanded:bg-muted aria-expanded:text-foreground',
        /*
         * One tint in both themes, thin enough for the label to clear AA on it
         * at rest and under the pointer, on every surface a button stands on.
         * The focus outline is the label's own red at full strength, standing
         * off the button like every other variant's.
         */
        destructive:
          'bg-destructive/10 hover:bg-destructive/14 data-pending:bg-destructive/14 text-destructive focus-visible:outline-destructive',
        /*
         * A label with no fill under it is text on the surface, so it takes
         * the accent's text tone. `text-primary` is the brand fill, which read
         * 4.40:1 on the light canvas and 2.71:1 on a dark sheet.
         */
        link: 'text-accent-foreground underline-offset-4 hover:underline',
      },
      size: {
        default:
          'h-8 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
        xs: 'h-6 gap-1 rounded-[min(var(--radius-md),10px)] px-2 text-xs in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*=size-])]:size-3',
        sm: 'h-7 gap-1 rounded-[min(var(--radius-md),12px)] px-2.5 text-[0.8rem] in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*=size-])]:size-3.5',
        lg: 'h-9 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
        icon: 'size-8',
        'icon-xs':
          'size-6 rounded-[min(var(--radius-md),10px)] in-data-[slot=button-group]:rounded-lg [&_svg:not([class*=size-])]:size-3',
        'icon-sm':
          'size-7 rounded-[min(var(--radius-md),12px)] in-data-[slot=button-group]:rounded-lg',
        'icon-lg': 'size-9',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);
export type ButtonVariants = VariantProps<typeof buttonVariants>;
