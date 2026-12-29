<script setup lang="ts">
/**
 * One currency of the list: its full name, its code and one choice, «show
 * amounts in it». The choice is the whole row, because the row says nothing
 * else and a tick alone is too small for a finger.
 *
 * Everything done once in a while (its place, the main one, taking it off)
 * waits behind «⋯», in words. The menu closes after a move: the row leaves
 * with the menu beside it, and a second tap on the same spot of the glass would
 * land on another item.
 *
 * Where the row is narrow for its text (a large text on a phone) the name takes
 * a line of its own, as wide as the card, under the tick and the mark.
 */
import { EllipsisIcon } from '@lucide/vue';
import { useId } from 'vue';
import { useI18n } from 'vue-i18n';
import type { CurrencyUsage } from '@magermoney/contracts';
import {
  Button,
  CurrencyIcon,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  type CurrencyOption,
} from '@magermoney/ui';
import CurrencyRefusal from './CurrencyRefusal.vue';

defineProps<{
  currency: CurrencyOption;
  /** Somebody quotes a rate for it; without one it has to be typed by hand. */
  quoted: boolean;
  /** Amounts are shown in it. */
  shown: boolean;
  /** The choice cannot change now: the last one shown, or five already are. */
  locked: boolean;
  main?: boolean;
  first?: boolean;
  last?: boolean;
  /** The only currency of the list, which cannot leave it. */
  only: boolean;
  /** A removal is on its way. */
  busy: boolean;
  /** And it is of this one. */
  leaving?: boolean;
  /** Why the last attempt to take it off came to nothing. */
  refusal?: string;
  /** The records that kept it, when they did. */
  usage?: CurrencyUsage;
}>();
const emit = defineEmits<{
  toggle: [];
  move: [to: 'first' | -1 | 1];
  makeMain: [];
  remove: [];
}>();

const { t } = useI18n();
const refusalId = useId();
const item = 'min-h-11 px-3 text-base';
</script>

<template>
  <li class="@container/row">
    <div class="relative flex items-center @max-[14rem]/row:items-start">
      <label
        class="has-focus-visible:outline-ring flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-lg py-2 ps-3 outline-offset-[-2px] has-focus-visible:outline-2 @max-[14rem]/row:flex-wrap @max-[14rem]/row:pe-3"
        :class="locked ? 'cursor-not-allowed' : 'hover:bg-muted/60 cursor-pointer'"
        :data-testid="`currency-choice-${currency.code}`"
      >
        <input
          type="checkbox"
          class="accent-primary size-5 shrink-0 outline-none disabled:opacity-50"
          :checked="shown"
          :disabled="locked"
          :data-testid="`switch-toggle-${currency.code}`"
          @change="emit('toggle')"
        />
        <!-- The code is written beside the name; the mark need not say it again. -->
        <span aria-hidden="true" class="flex shrink-0">
          <CurrencyIcon :code="currency.code" :kind="currency.kind" :size="24" />
        </span>
        <span class="flex min-w-0 flex-1 flex-col @max-[14rem]/row:basis-full">
          <span class="text-sm wrap-anywhere @max-[14rem]/row:hyphens-auto">{{
            currency.name
          }}</span>
          <span class="text-muted-foreground flex flex-wrap gap-x-2 text-xs">
            <span class="font-mono tracking-[0.08em]">{{ currency.code }}</span>
            <span v-if="main" :data-testid="`main-note-${currency.code}`">{{
              t('currencies.main')
            }}</span>
            <span v-if="!quoted" class="wrap-anywhere">{{ t('currencies.noRateSource') }}</span>
          </span>
        </span>
      </label>

      <DropdownMenu>
        <DropdownMenuTrigger as-child :disabled="leaving">
          <Button
            variant="ghost"
            size="icon"
            type="button"
            class="text-muted-foreground size-11 shrink-0 @max-[14rem]/row:absolute @max-[14rem]/row:end-0 @max-[14rem]/row:top-0"
            :aria-label="t('currencies.actions', { name: currency.name })"
            :aria-describedby="refusal ? refusalId : undefined"
            :pending="leaving"
            :pending-label="t('pending.removing')"
            :data-testid="`currency-more-${currency.code}`"
          >
            <EllipsisIcon class="size-5" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" class="w-72 max-w-[calc(100vw-1rem)]">
          <template v-if="shown">
            <DropdownMenuItem
              v-if="!main"
              :class="item"
              :data-testid="`switch-main-${currency.code}`"
              @select="emit('makeMain')"
            >
              <span class="flex flex-col py-1">
                {{ t('currencies.makeMain') }}
                <span class="text-muted-foreground text-xs">{{ t('currencies.mainHint') }}</span>
              </span>
            </DropdownMenuItem>
            <DropdownMenuItem
              :class="item"
              :disabled="first"
              :data-testid="`switch-first-${currency.code}`"
              @select="emit('move', 'first')"
            >
              {{ t('currencies.moveFirst') }}
            </DropdownMenuItem>
            <DropdownMenuItem
              :class="item"
              :disabled="first"
              :data-testid="`switch-up-${currency.code}`"
              @select="emit('move', -1)"
            >
              {{ t('currencies.moveUp') }}
            </DropdownMenuItem>
            <DropdownMenuItem
              :class="item"
              :disabled="last"
              :data-testid="`switch-down-${currency.code}`"
              @select="emit('move', 1)"
            >
              {{ t('currencies.moveDown') }}
            </DropdownMenuItem>
          </template>
          <DropdownMenuItem
            variant="destructive"
            :class="item"
            :disabled="only || busy"
            :data-testid="`currency-remove-${currency.code}`"
            @select="emit('remove')"
          >
            <span class="flex flex-col py-1">
              {{ t('currencies.remove') }}
              <span v-if="only" class="text-xs">{{ t('errors.lastCurrency') }}</span>
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
    <CurrencyRefusal v-if="refusal" :id="refusalId" :reason="refusal" :usage="usage" />
  </li>
</template>
