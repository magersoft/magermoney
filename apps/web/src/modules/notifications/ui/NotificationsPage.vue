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
import { connection, disconnect, problem, PushUnavailable } from '@/shared/notifications/device';
import type { Preferences } from '@magermoney/contracts/push';
import ru from '@/locales/notifications.ru.json';
import en from '@/locales/notifications.en.json';

const { t, locale } = useI18n({ useScope: 'local', messages: { ru, en } });
usePageTitle(() => t('notifications.heading'));
const client = connection(useApi(), useOwnerId()()!);
const issue = ref<ReturnType<typeof problem> | 'failed' | 'dismissed' | 'unavailable'>(problem());
const lost = ref(false);
const scheduled = ref<boolean>();
const busy = ref(false);
const testResult = ref<'sent' | 'testFailed'>();
const current = ref<Preferences | null>(null);
const language = () => (locale.value === 'ru' ? ('ru' as const) : ('en' as const));
const rows = computed(() =>
  current.value
    ? (['enabled', 'expenses', 'payday', 'balances', 'details'] as const)
    : (['enabled'] as const),
);
const row =
  'flex min-h-11 items-center justify-between gap-3 px-3 py-2 text-sm font-medium @max-[14rem]:flex-col @max-[14rem]:items-start @max-[14rem]:gap-1 @max-[14rem]:px-2';
const hourLabel = (hour: number) => String(hour).padStart(2, '0') + ':00';
async function act(work: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  testResult.value = undefined;
  try {
    await work();
  } catch (error) {
    issue.value = error instanceof PushUnavailable ? 'unavailable' : (problem() ?? 'failed');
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
      scheduled.value = client.scheduled;
      lost.value = client.lost;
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
      else lost.value = false;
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
    testResult.value = (await client.test().catch(() => false)) ? 'sent' : 'testFailed';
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
      {{ t('notifications.heading') }}
    </h1>
    <div v-if="issue" class="flex flex-col gap-3">
      <p role="status" :data-testid="'push-' + issue">
        {{ t('notifications.' + issue) }}
      </p>
      <Button
        v-if="issue !== 'install' && issue !== 'unsupported' && issue !== 'unavailable'"
        variant="outline"
        :disabled="busy"
        @click="check"
      >
        {{ t('notifications.retry') }}
      </Button>
    </div>
    <template v-else>
      <div
        v-for="group in current ? ['device', 'reasons', 'privacy'] : ['device']"
        :key="group"
        class="@container flex flex-col gap-2"
      >
        <h2 class="text-base font-medium">
          {{ t('notifications.' + group) }}
        </h2>
        <RowGroup :aria-label="t('notifications.' + group)">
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
            <span :id="'push-' + key">{{ t('notifications.' + key) }}</span>
            <Switch
              :model-value="key === 'enabled' ? !!current : !!current?.[key]"
              :aria-disabled="busy"
              :aria-labelledby="'push-' + key"
              :data-testid="'push-' + key"
              @click.stop
              @update:model-value="toggle(key)"
            />
          </li>
          <li v-if="current && group === 'device'" :class="row" class="flex-wrap">
            <span id="push-time">{{ t('notifications.time') }}</span>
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
        <p v-if="group === 'device' && lost" role="status" data-testid="push-lost" class="text-sm">
          {{ t('notifications.lost') }}
        </p>
        <p
          v-if="group === 'device' && scheduled === false"
          role="status"
          data-testid="push-paused"
          class="text-sm"
        >
          {{ t('notifications.paused') }}
        </p>
        <p v-else-if="group !== 'device' || scheduled" class="text-sm text-muted-foreground">
          {{
            t(
              group === 'device'
                ? 'notifications.daily'
                : group === 'reasons'
                  ? 'notifications.weekly'
                  : 'notifications.preview',
            )
          }}
        </p>
      </div>
      <div v-if="current" class="flex flex-col gap-2">
        <Button
          variant="outline"
          class="min-h-11 h-auto whitespace-normal"
          :aria-disabled="busy"
          data-testid="push-test"
          @click="test"
        >
          {{ t('notifications.test') }}
        </Button>
        <p
          v-if="testResult"
          role="status"
          :data-testid="'push-' + testResult"
          class="text-sm text-muted-foreground"
        >
          {{ t('notifications.' + testResult) }}
        </p>
        <Button v-if="testResult === 'testFailed'" variant="outline" @click="check">
          {{ t('notifications.retry') }}
        </Button>
      </div>
    </template>
  </section>
</template>
