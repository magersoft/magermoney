import { err, ok, type Result } from 'neverthrow';
import type { OnboardingDto, OnboardingInput } from '@magermoney/contracts';
import type { AppDeps } from '../../../app.js';
import { NotFoundError } from '../../../shared/errors/http.js';

export const onboarding =
  (deps: Pick<AppDeps, 'uow' | 'clock'>) =>
  async (userId: string, input: OnboardingInput): Promise<Result<OnboardingDto, NotFoundError>> =>
    deps.uow(async ({ profiles }) => {
      const profile = await profiles.lock(userId);
      if (!profile) return err(new NotFoundError('profile'));
      if (profile.onboardingCompletedAt !== null)
        return ok({ state: 'done', onboardingCompletedAt: profile.onboardingCompletedAt });

      if (input.action === 'check' && !(await profiles.hasFinancialRecords(userId)))
        return ok({ state: 'offer', onboardingCompletedAt: null });

      const onboardingCompletedAt = deps.clock.now().toISOString();
      const updated = await profiles.update(userId, { onboardingCompletedAt });
      if (!updated) return err(new NotFoundError('profile'));
      return ok({ state: 'done', onboardingCompletedAt });
    });
