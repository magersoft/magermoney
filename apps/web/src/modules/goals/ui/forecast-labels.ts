import type { GoalForecast } from '@magermoney/domain';

type Reason = Extract<GoalForecast, { kind: 'none' }>['reason'];

export const FORECAST_KEYS = {
  achieved: 'goals.forecast.achieved',
  not_enough_history: 'goals.forecast.not_enough_history',
  not_advancing: 'goals.forecast.not_advancing',
  too_far: 'goals.forecast.too_far',
} satisfies { [R in Reason]: `goals.forecast.${R}` };
