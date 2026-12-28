<script setup lang="ts">
/** A Reload button outside `RouteError`: it says so itself when there is no server to reload from. */
import { useI18n } from 'vue-i18n';
import { Button } from '@magermoney/ui';
import { useReload } from './reload';

defineOptions({ inheritAttrs: false });
const { t } = useI18n();
const { pending, silent, reload } = useReload();
</script>

<template>
  <p v-if="silent" role="alert" class="w-full text-sm leading-relaxed">
    {{ t('route.silent') }}
  </p>
  <Button
    type="button"
    v-bind="$attrs"
    :aria-busy="pending || undefined"
    :aria-disabled="pending || undefined"
    @click="reload"
  >
    <slot>{{ t('route.reload') }}</slot>
  </Button>
</template>
