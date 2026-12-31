import { onScopeDispose, shallowRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useQueryClient } from '@tanstack/vue-query';
import { untilNextSheet, useToast } from '@magermoney/ui';
import { deviceWarning } from '@/shared/api/device-save';
import { ApiError, isUnanswered, NotSentError } from '@/shared/api/client';
import { DeletionUnknownError } from '@/shared/api/deletion';
import { deleteErrorKeyFor, errorKeyFor } from '@/shared/api/error-messages';
import { SavedBeforeError } from '@/shared/api/idempotency';
import { lateAnswers, type LateAnswer } from '@/shared/api/late-answers';
import { waitedLong, waitedRead, waitedSome } from '@/shared/api/use-write-wait';
import { formatMonth, type DateLocale } from '@/shared/dates/format';
import { usePrivacy } from '@/shared/privacy';

/** It answers a question the person may have left a while ago. For each, up to four of them. */
const TO_READ = 10_000;
/** Each time under an id of its own: told again under that of a message on its way out, it would leave with it. */
let waits = 0;
const waitId = () => `write-wait-${waits}`;

/** What came of it, and what there is to do about that. */
interface Words {
  title: string;
  why?: string;
}

/**
 * There may be no form to press «Save» on any more: it says what to look at or to
 * enter anew, and never to try again.
 */
function wordsOf({ deletes, overtook, unlisted, closedMonth, failure }: LateAnswer): Words {
  /* Once the list has been read there is nothing left to promise, and it is saved all the same. */
  if (unlisted)
    return { title: 'write.unlisted', ...(unlisted.value ? { why: 'write.why.unlisted' } : {}) };
  if (overtook) return { title: 'write.overtook', why: 'write.why.overtook' };
  const broke = failure instanceof ApiError && failure.status >= 500;
  if (deletes) {
    if (failure === undefined) return { title: 'write.deleted' };
    if (failure instanceof DeletionUnknownError || isUnanswered(failure))
      return { title: 'write.unknown', why: 'offline.deleteUnknown' };
    const otherwise = broke ? 'write.why.deleteFailed' : 'write.why.deleteRefused';
    return { title: 'write.notDeleted', why: deleteErrorKeyFor(failure, otherwise) };
  }
  if (closedMonth) return { title: 'write.closedMonth', why: 'write.why.closedMonth' };
  if (failure === undefined) return { title: 'write.saved' };
  if (failure instanceof SavedBeforeError)
    return failure.same
      ? { title: 'write.saved' }
      : { title: 'write.savedEarlier', why: errorKeyFor(failure, 'write.why.refused') };
  if (failure instanceof NotSentError) return { title: 'write.notSaved', why: 'write.why.notSent' };
  if (isUnanswered(failure)) return { title: 'write.unknown', why: 'write.why.unknown' };
  const otherwise = broke ? 'write.why.failed' : 'write.why.refused';
  return { title: 'write.notSaved', why: errorKeyFor(failure, otherwise) };
}

/**
 * What is said of a write the server is slow about, from one place for every form.
 *
 * While somebody waits: that it takes longer than usual, and then that there is no
 * answer yet, and to neither close the app nor press again. A write that has its answer is
 * told as taken, and only its lists are waited for. After a form was let go of (`write-time.ts`) or left: what was being
 * written, how it ended, and everything is read again, for whose lists it changed is
 * known to the form alone.
 *
 * Behind the lock both wait: words for nobody, or gone before anyone could read them.
 * All that came meanwhile is told, in one notice: of several, one would lie over the
 * others, and a refusal under it would go unread.
 */
export function useWriteWords(): void {
  const { t, locale } = useI18n();
  const { toast } = useToast();
  const { closed } = usePrivacy();
  const qc = useQueryClient();

  watch(
    () =>
      closed.value || deviceWarning.value
        ? undefined
        : waitedLong.value
          ? 'silent'
          : waitedRead.value
            ? 'read'
            : waitedSome.value && 'slow',
    (now, was) => {
      if (!now) return void (was && toast.dismiss(waitId()));
      if (!was) waits++;
      /* One notice whose words change: it does not go and come back in between. */
      if (now === 'slow')
        toast(() => t('pending.slow'), {
          id: waitId(),
          description: undefined,
          duration: Number.POSITIVE_INFINITY,
        });
      else
        toast(() => t(now === 'read' ? 'write.readTitle' : 'write.waitTitle'), {
          id: waitId(),
          description: () => t(now === 'read' ? 'write.readBody' : 'write.waitBody'),
          duration: Number.POSITIVE_INFINITY,
        });
    },
  );
  onScopeDispose(() => toast.dismiss(waitId()));

  /** The notice in sight, and what it tells: the next answer is added to it. */
  let id: string | number | undefined;
  const told = shallowRef<readonly LateAnswer[]>([]);
  const over = () => {
    id = undefined;
    told.value = [];
  };
  /* It names what one person has been writing. */
  onScopeDispose(() => void (id !== undefined && toast.dismiss(id)));
  /* What was not known then is known now. */
  const outdated = (one: LateAnswer, now: readonly LateAnswer[]) =>
    wordsOf(one).title === 'write.unknown' &&
    now.some((other) => other.kind === one.kind && !!other.deletes === !!one.deletes);

  /* Of one record that several older tries were written over there is one thing to say. */
  const again = (one: LateAnswer, i: number, all: readonly LateAnswer[]) =>
    one.overtook === true &&
    one.record !== undefined &&
    all.findIndex((other) => other.overtook && other.record === one.record) < i;

  /* The form of a record that is not in its list yet may tell of the same save: by the same
     answer. By the kind alone it would be silent about another record. */
  const twice = (one: LateAnswer, all: readonly LateAnswer[]) =>
    wordsOf(one).title === 'write.saved' &&
    one.answer !== undefined &&
    all.some((other) => other.unlisted && other.answer === one.answer);

  /* What the reason is depends on the mask, so it is asked for where it is drawn. */
  const title = (one: LateAnswer) => t(wordsOf(one).title, { what: t(`write.kind.${one.kind}`) });
  const why = (one: LateAnswer) => {
    const key = wordsOf(one).why;
    if (key === undefined) return '';
    const month =
      one.closedMonth && formatMonth(`${one.closedMonth}-01`, locale.value as DateLocale);
    return t(key, { month: month ?? '' });
  };

  /**
   * Of several, each on a line of its own. The parts are texts of their own as well: where a
   * promise is over only that is taken out, and nothing is read out for a second time.
   */
  const lines = (all: readonly LateAnswer[]) =>
    all.flatMap((one, i) => [`${i ? '\n' : ''}${title(one)}`, why(one) && `. ${why(one)}`]);

  watch(
    () => (closed.value ? [] : lateAnswers.value),
    (now) => {
      if (now.length === 0) return;
      lateAnswers.value = [];
      if (!now.every((one) => one.unlisted)) void qc.invalidateQueries();
      const all = [...told.value.filter((one) => !outdated(one, now)), ...now].filter(
        (one, i, both) => !again(one, i, both) && !twice(one, both),
      );
      /* All of it is in sight already. */
      if (all.length === told.value.length && all.every((one, i) => one === told.value[i])) return;
      if (id !== undefined) toast.dismiss(id);
      told.value = all;
      const [only] = all;
      const mine =
        all.length === 1 && only
          ? toast(() => title(only), {
              duration: TO_READ,
              ...(why(only) ? { description: () => why(only) } : {}),
              onDismiss: end,
              onAutoClose: end,
            })
          : toast(() => t('write.many'), {
              duration: TO_READ * Math.min(all.length, 4),
              description: () => lines(all),
              onDismiss: end,
              onAutoClose: end,
            });
      function end() {
        if (id === mine) over();
      }
      id = mine;
    },
    { immediate: true },
  );

  /* Where all it tells is done, by now or from the start, the next sheet takes it away. */
  const done = (one: LateAnswer) =>
    one.failure === undefined && !one.overtook && !one.unlisted?.value;
  watch(
    () => told.value.every(done) && told.value,
    (all) => {
      if (all && id !== undefined) untilNextSheet(id);
    },
    { immediate: true },
  );
}
