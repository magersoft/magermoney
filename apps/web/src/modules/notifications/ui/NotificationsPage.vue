<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  Button,
  PendingLine,
  RowGroup,
  Skeleton,
  Switch,
  Select,
  SelectTrigger,
  SelectValue,
  SelectItem,
  SelectContent,
} from '@magermoney/ui';
import { useApi, useOwnerId } from '@/shared/api/use-api';
import { useWriteWait } from '@/shared/api/use-write-wait';
import { usePageTitle } from '@/shared/layout/page-bar';
import {
  connection,
  DEVICE,
  disconnect,
  problem,
  PushUnavailable,
} from '@/shared/notifications/device';
import type { Preferences } from '@magermoney/contracts/push';
import ru from '@/locales/notifications.ru.json';
import en from '@/locales/notifications.en.json';

const { t, locale } = useI18n({ useScope: 'local', messages: { ru, en } });
usePageTitle(() => t('notifications.heading'));
const client = connection(useApi(), useOwnerId()()!);
const issue = ref<ReturnType<typeof problem> | 'failed' | 'dismissed' | 'unavailable'>(problem());
const lost = ref(false);
const scheduled = ref<boolean>();
type Row = 'enabled' | 'expenses' | 'payday' | 'balances' | 'details';
/** What was pressed and has no answer yet. */
const doing = ref<Row | 'hour' | 'test' | 'check'>();
const busy = computed(() => doing.value !== undefined);
/**
 * Until the first answer nobody knows whether the reminders are on, and «off» would be a
 * guess. What this device has kept says only how many rows to leave room for.
 */
const known = ref(false);
const expected = localStorage.getItem(DEVICE) !== null;
const testResult = ref<'sent' | 'testFailed'>();
const current = ref<Preferences | null>(null);
const language = () => (locale.value === 'ru' ? ('ru' as const) : ('en' as const));
const on = computed(() => (known.value ? current.value !== null : expected));
const rows = computed<Row[]>(() =>
  on.value ? ['enabled', 'expenses', 'payday', 'balances', 'details'] : ['enabled'],
);
const row =
  'flex min-h-11 items-center justify-between gap-3 px-3 py-2 text-sm font-medium @max-[14rem]:flex-col @max-[14rem]:items-start @max-[14rem]:gap-1 @max-[14rem]:px-2';
const hourLabel = (hour: number) => String(hour).padStart(2, '0') + ':00';
const wait = useWriteWait();
async function act(what: NonNullable<typeof doing.value>, work: () => Promise<void>) {
  if (busy.value) return;
  doing.value = what;
  testResult.value = undefined;
  /* Turning them on waits for the person too, who is asked by the device; a read says it by its own rule. */
  const asks = what === 'check' || (what === 'enabled' && !current.value);
  const answered = asks ? () => {} : wait.begin();
  try {
    await work();
  } catch (error) {
    issue.value = error instanceof PushUnavailable ? 'unavailable' : (problem() ?? 'failed');
  } finally {
    answered();
    doing.value = undefined;
  }
}
function check() {
  if (document.hidden || busy.value) return;
  const found = problem();
  if (found) issue.value = found;
  else
    void act('check', async () => {
      current.value = await client.load(language());
      known.value = true;
      issue.value = null;
      scheduled.value = client.scheduled;
      lost.value = client.lost;
    });
}
function toggle(key: Row) {
  if (!known.value) return;
  void act(key, async () => {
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
  void act('hour', async () => {
    if (current.value)
      current.value = await client.change({ ...current.value, hour: Number(value) });
  });
}
function test() {
  void act('test', async () => {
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
        :pending="doing === 'check'"
        :pending-label="t('notifications.checking')"
        @click="check"
      >
        {{ t('notifications.retry') }}
      </Button>
    </div>
    <template v-else>
      <div
        v-for="group in on ? ['device', 'reasons', 'privacy'] : ['device']"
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
            class="cursor-pointer data-pending:bg-surface-sunken"
            :data-pending="doing === key ? '' : undefined"
            @click="toggle(key)"
          >
            <span :id="'push-' + key">{{ t('notifications.' + key) }}</span>
            <Skeleton v-if="!known" class="h-[1.15rem] w-8 rounded-full" />
            <Switch
              v-else
              :model-value="key === 'enabled' ? !!current : !!current?.[key]"
              :aria-disabled="busy || undefined"
              :aria-busy="doing === key || undefined"
              :aria-labelledby="'push-' + key"
              :data-testid="'push-' + key"
              @click.stop
              @update:model-value="toggle(key)"
            >
              <!-- In the thumb, the one place of the row where the ring moves nothing. -->
              <template #thumb>
                <PendingLine
                  :pending="doing === key"
                  :label="
                    t(
                      key !== 'enabled'
                        ? 'notifications.saving'
                        : current
                          ? 'notifications.turningOff'
                          : 'notifications.turningOn',
                    )
                  "
                  class="text-foreground grid size-full place-items-center text-[0.65rem] dark:text-background [&>span]:sr-only"
                />
              </template>
            </Switch>
          </li>
          <li v-if="on && group === 'device'" :class="row" class="flex-wrap">
            <span id="push-time">{{ t('notifications.time') }}</span>
            <Skeleton v-if="!current" class="my-1.5 h-8 w-20 rounded-md" />
            <Select
              v-else
              :model-value="String(current.hour)"
              :disabled="busy && doing !== 'hour'"
              @update:model-value="changeHour"
            >
              <SelectTrigger
                aria-labelledby="push-time"
                class="relative ms-auto min-h-11 w-auto border-transparent text-muted-foreground"
                :aria-busy="doing === 'hour' ? 'true' : undefined"
                data-testid="push-hour"
              >
                <PendingLine
                  :pending="doing === 'hour'"
                  :label="t('notifications.saving')"
                  class="absolute end-full me-2 [&>span]:sr-only"
                />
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
        <Skeleton v-else-if="!known" class="h-5 w-2/3" />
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
          :disabled="busy"
          :pending="doing === 'test'"
          :pending-label="t('notifications.sending')"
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
