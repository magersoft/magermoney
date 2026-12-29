<script setup lang="ts">
/**
 * What a screen shows in place of content that is not coming: the device is
 * offline, or what did arrive cannot be put together. A failure has
 * `RouteError`; this is its sibling — the same place on the screen, the same
 * shape — plus the one line that says why and what helps.
 *
 * A status rather than an alert: nothing went wrong on the person's side, and
 * the screen should not interrupt whatever a screen reader was saying.
 */
import { Button } from '@magermoney/ui';

defineProps<{
  title: string;
  body: string;
  actionLabel: string;
  pending?: boolean;
  pendingLabel?: string;
}>();
const emit = defineEmits<{ action: [] }>();
</script>

<template>
  <div role="status" data-slot="screen-notice" class="mt-10 text-center">
    <p class="text-lg font-semibold">
      {{ title }}
    </p>
    <p class="mx-auto mt-1 max-w-xs text-sm text-balance text-muted-foreground">
      {{ body }}
    </p>
    <Button
      type="button"
      class="mt-4 min-h-9 pointer-coarse:min-h-11"
      :pending="pending"
      :pending-label="pendingLabel"
      reserve
      @click="emit('action')"
    >
      {{ actionLabel }}
    </Button>
  </div>
</template>
