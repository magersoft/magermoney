import { onScopeDispose } from 'vue';
import { useI18n } from 'vue-i18n';
import { announce } from '@magermoney/ui';
import { DeletionUnknownError } from '@/shared/api/deletion';
import { tellsLate, type WriteKind } from '@/shared/api/late-answers';

/**
 * What a screen of one record does about its «Delete» (`useDeletion`): once the
 * record is gone, so is the screen. Also when the answer comes after the person was
 * told that nobody knows: a screen of what is not there invites to change it.
 *
 *   const deletion = useDeletionEnd('goal', () => router.replace({ name: 'savings' }));
 *   await deletion(() => archive(id), {
 *     done: () => toast.success(t('goals.deleted')),
 *     failed: (e) => {
 *       if (question.askAgain(e)) return () => {};
 *       const key = () => deleteErrorKeyFor(e, 'goals.deleteFailed');
 *       const id = toast.error(() => t(key()), staysFor(key()));
 *       return () => toast.dismiss(id);
 *     },
 *   });
 *
 * `failed` returns what takes its words back: they are not true once it is known, nor
 * of the next press.
 * Without a `done` that it is gone is told to a screen reader alone: the others see it.
 * To somebody who has left the screen the app tells how it ended (`useWriteWords`),
 * and nobody is brought anywhere.
 */
export function useDeletionEnd(kind: WriteKind, leave: () => unknown) {
  const { t } = useI18n();
  let gone = false;
  let takeBack = () => {};
  onScopeDispose(() => (gone = true));

  return async function deletion(
    send: () => Promise<unknown>,
    { done, failed }: { done?: () => void; failed: (error: unknown) => () => void },
  ): Promise<void> {
    const tell = tellsLate(kind, true);
    takeBack();
    takeBack = () => {};
    try {
      await send();
    } catch (error) {
      if (gone) return tell(error);
      const mine = (takeBack = failed(error));
      if (error instanceof DeletionUnknownError)
        void error.answered.then((deleted) => {
          mine();
          if (deleted && !gone) void leave();
        });
      return;
    }
    if (gone) return tell();
    if (done) done();
    else announce(t('pending.deleted'));
    await leave();
  };
}
