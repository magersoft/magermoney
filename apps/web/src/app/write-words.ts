import { onScopeDispose, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useQueryClient } from '@tanstack/vue-query';
import { untilNextSheet, useToast } from '@magermoney/ui';
import { ApiError, isUnanswered } from '@/shared/api/client';
import { errorKeyFor } from '@/shared/api/error-messages';
import { SavedBeforeError } from '@/shared/api/idempotency';
import { lateAnswer } from '@/shared/api/late-answers';
import { waitedLong } from '@/shared/api/use-write-wait';
import { usePrivacy } from '@/shared/privacy';

/** It answers a question the person may have left a while ago. */
const TO_READ = 10_000;
const WAIT = 'write-wait';

/**
 * What is said of a write the server is slow about, from one place for every form.
 *
 * While somebody waits: it is not a failure, nothing is lost, and there is no need
 * to press again. After a form was let go of (`write-time.ts`) or left: how it ended, and
 * everything is read again, for whose lists it changed is known to the form alone.
 *
 * Behind the lock both wait: words for nobody, or gone before anyone could read them.
 */
export function useWriteWords(): void {
  const { t } = useI18n();
  const { toast } = useToast();
  const { closed } = usePrivacy();
  const qc = useQueryClient();

  watch(
    () => waitedLong.value && !closed.value,
    (now) => {
      if (!now) return void toast.dismiss(WAIT);
      toast(() => t('write.waitTitle'), {
        id: WAIT,
        description: () => t('write.waitBody'),
        duration: Number.POSITIVE_INFINITY,
      });
    },
  );
  onScopeDispose(() => toast.dismiss(WAIT));

  watch(
    () => !closed.value && lateAnswer.value,
    (answer) => {
      if (!answer) return;
      lateAnswer.value = undefined;
      const { failure } = answer;
      const why = () => t(errorKeyFor(failure, 'write.refused'));
      void qc.invalidateQueries();
      const before = failure instanceof SavedBeforeError ? failure : undefined;
      if (failure === undefined || before?.same)
        untilNextSheet(toast(() => t('write.lateSaved'), { duration: TO_READ }));
      else if (failure instanceof ApiError && !before && !isUnanswered(failure))
        toast(() => t('write.lateRefused'), { duration: TO_READ, description: why });
      else toast(why, { duration: TO_READ });
    },
    { immediate: true },
  );
}
