import {
  OnboardingDtoSchema,
  type OnboardingDto,
  type OnboardingInput,
} from '@magermoney/contracts';
import { parse, type ApiClient } from '@/shared/api/client';

/** `POST /me/onboarding`, and nothing else. */
export const onboardingApi = (client: ApiClient) => ({
  send: async (action: OnboardingInput['action'], signal: AbortSignal): Promise<OnboardingDto> =>
    parse(
      await client.fetch('/me/onboarding', {
        method: 'POST',
        body: JSON.stringify({ action }),
        signal,
      }),
      OnboardingDtoSchema,
    ),
});
