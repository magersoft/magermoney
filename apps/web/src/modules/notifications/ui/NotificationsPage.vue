<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  Button,
  RowGroup,
  Switch,
  Select,
  SelectTrigger,
  SelectValue,
  SelectItem,
  SelectContent,
} from '@magermoney/ui';
import { useApi, useOwnerId } from '@/shared/api/use-api';
import { usePageTitle } from '@/shared/layout/page-bar';
import { connection, disconnect, problem } from '@/shared/notifications/device';
import type { Preferences } from '@magermoney/contracts/push';
import ru from '@/locales/notifications.ru.json';
import en from '@/locales/notifications.en.json';

const { t, locale } = useI18n({ useScope: 'local', messages: { ru, en } });
usePageTitle(() => t('heading'));
const client = connection(useApi(), useOwnerId()()!);
const issue = ref<ReturnType<typeof problem> | 'failed' | 'dismissed'>(problem());
const busy = ref(false);
const sent = ref(false);
const current = ref<Preferences | null>(null);
const language = () => (locale.value === 'ru' ? ('ru' as const) : ('en' as const));
const rows = computed(() =>
  current.value
    ? (['enabled', 'expenses', 'payday', 'balances', 'details'] as const)
    : (['enabled'] as const),
);
const row =
  'flex min-h-11 items-center justify-between gap-3 px-3 py-2 text-sm font-medium wrap-anywhere';
const hourLabel = (hour: number) => String(hour).padStart(2, '0') + ':00';
async function act(work: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  sent.value = false;
  try {
    await work();
  } catch {
    issue.value = problem() ?? 'failed';
  } finally {
    busy.value = false;
  }
}
function check() {
  if (document.hidden || busy.value) return;
  issue.value = problem();
  if (!issue.value)
    void act(async () => {
      current.value = await client.load(language());
    });
}
function toggle(key: (typeof rows.value)[number]) {
  void act(async () => {
    if (key !== 'enabled' && current.value) {
      current.value = await client.change({ ...current.value, [key]: !current.value[key] });
    } else if (current.value) {
      current.value = null;
      if (!(await disconnect())) issue.value = 'failed';
    } else {
      current.value = await client.enable({
        expenses: true,
        payday: true,
        balances: true,
        details: false,
        hour: 10,
        zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        locale: language(),
      });
      if (!current.value) issue.value = problem() ?? 'dismissed';
    }
  });
}
function changeHour(value: unknown) {
  void act(async () => {
    if (current.value)
      current.value = await client.change({ ...current.value, hour: Number(value) });
  });
}
function test() {
  void act(async () => {
    sent.value = await client.test();
    if (!sent.value) issue.value = 'failed';
  });
}
onMounted(() => {
  check();
  window.addEventListener('online', check);
  window.addEventListener('offline', check);
  document.addEventListener('visibilitychange', check);
});
onUnmounted(() => {
  window.removeEventListener('online', check);
  window.removeEventListener('offline', check);
  document.removeEventListener('visibilitychange', check);
});
</script>
<template>
  <section class="flex flex-col gap-6 pb-8" :aria-busy="busy">
    <h1 class="sr-only text-2xl font-semibold md:not-sr-only">
      {{ t('heading') }}
    </h1>
    <div v-if="issue" class="flex flex-col gap-3">
      <p role="status" :data-testid="'push-' + issue">
        {{ t(issue) }}
      </p>
      <Button
        v-if="issue !== 'install' && issue !== 'unsupported'"
        variant="outline"
        :disabled="busy"
        @click="check"
      >
        {{ t('retry') }}
      </Button>
    </div>
    <template v-else>
      <div
        v-for="group in current ? ['device', 'reasons', 'privacy'] : ['device']"
        :key="group"
        class="flex flex-col gap-2"
      >
        <h2 class="text-base font-medium">
          {{ t(group) }}
        </h2>
        <RowGroup :aria-label="t(group)">
          <li
            v-for="key in rows.filter(
              (k) =>
                (k === 'enabled' ? 'device' : k === 'details' ? 'privacy' : 'reasons') === group,
            )"
            :key="key"
            :class="row"
            class="cursor-pointer"
            @click="toggle(key)"
          >
            <span :id="'push-' + key">{{ t(key) }}</span>
            <Switch
              :model-value="key === 'enabled' ? !!current : !!current?.[key]"
              :disabled="busy"
              :aria-labelledby="'push-' + key"
              :data-testid="'push-' + key"
              @click.stop
              @update:model-value="toggle(key)"
            />
          </li>
          <li v-if="current && group === 'device'" :class="row" class="flex-wrap">
            <span id="push-time">{{ t('time') }}</span>
            <Select
              :model-value="String(current.hour)"
              :disabled="busy"
              @update:model-value="changeHour"
            >
              <SelectTrigger
                aria-labelledby="push-time"
                class="ms-auto min-h-11 w-auto border-transparent text-muted-foreground"
                data-testid="push-hour"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem v-for="n in 24" :key="n" :value="String(n - 1)">
                  {{ hourLabel(n - 1) }}
                </SelectItem>
              </SelectContent>
            </Select>
          </li>
        </RowGroup>
        <p class="text-sm text-muted-foreground">
          {{ t(group === 'device' ? 'daily' : group === 'reasons' ? 'weekly' : 'preview') }}
        </p>
      </div>
      <div v-if="current" class="flex flex-col gap-2">
        <Button
          variant="outline"
          class="min-h-11"
          :disabled="busy"
          data-testid="push-test"
          @click="test"
        >
          {{ t('test') }}
        </Button>
        <p v-if="sent" role="status" data-testid="push-sent" class="text-sm text-muted-foreground">
          {{ t('sent') }}
        </p>
      </div>
    </template>
  </section>
</template>
