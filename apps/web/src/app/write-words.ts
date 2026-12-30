import { onScopeDispose, shallowRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useQueryClient } from '@tanstack/vue-query';
import { untilNextSheet, useToast } from '@magermoney/ui';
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
  if (unlisted) return { title: 'write.unlisted', why: 'write.why.unlisted' };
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
      closed.value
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

  /* The form of a record that is not in its list yet may tell of the same save. */
  const twice = (one: LateAnswer, all: readonly LateAnswer[]) =>
    wordsOf(one).title === 'write.saved' &&
    all.some((other) => other.unlisted && other.kind === one.kind);

  /* The list that was promised is here, and the record in it if there still is one. */
  const listed = (one: LateAnswer) => one.unlisted?.value === false;

  /* What the reason is depends on the mask, so it is asked for where it is drawn. */
  const title = (one: LateAnswer) => t(wordsOf(one).title, { what: t(`write.kind.${one.kind}`) });
  const why = (one: LateAnswer) => {
    const key = wordsOf(one).why;
    if (key === undefined) return '';
    const month =
      one.closedMonth && formatMonth(`${one.closedMonth}-01`, locale.value as DateLocale);
    return t(key, { month: month ?? '' });
  };

  /** Where all it tells is done, the next sheet takes it away. */
  const passes = () => {
    if (told.value.every((one) => one.failure === undefined && !one.overtook && !one.unlisted))
      untilNextSheet(id!);
  };

  watch(
    () => (closed.value ? [] : lateAnswers.value),
    (came) => {
      if (came.length === 0) return;
      lateAnswers.value = [];
      const now = came.filter((one) => !listed(one));
      if (now.length === 0) return;
      if (!now.every((one) => one.unlisted)) void qc.invalidateQueries();
      const all = [...told.value.filter((one) => !outdated(one, now)), ...now].filter(
        (one, i, both) => !again(one, i, both) && !twice(one, both),
      );
      if (id !== undefined) toast.dismiss(id);
      told.value = all;
      /* Drawn from what is still to be told: a list may be read while the notice is in sight. */
      const left = () => {
        const some = all.filter((one) => !listed(one));
        return some.length ? some : all;
      };
      const mine = toast(() => (left().length === 1 ? title(left()[0]!) : t('write.many')), {
        duration: TO_READ * Math.min(all.length, 4),
        ...(all.length > 1 || why(all[0]!)
          ? {
              description: () =>
                left().length === 1
                  ? why(left()[0]!)
                  : left()
                      .map((one) => [title(one), why(one)].filter(Boolean).join('. '))
                      .join('\n'),
            }
          : {}),
        onDismiss: end,
        onAutoClose: end,
      });
      function end() {
        if (id === mine) over();
      }
      id = mine;
      passes();
    },
    { immediate: true },
  );

  watch(
    () => told.value.some(listed),
    (some) => {
      if (!some) return;
      told.value = told.value.filter((one) => !listed(one));
      if (id === undefined) return;
      if (told.value.length) return passes();
      toast.dismiss(id);
      over();
    },
  );
}
