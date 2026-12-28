import { localUrl, required } from './demo-user';

function origin(name: string) {
  const url = localUrl(name);
  if (!url.port || url.href !== url.origin + '/') {
    throw new Error(`${name} must be a loopback origin with an explicit port`);
  }
  return url.origin;
}

export function localEnvironment() {
  const web = origin('E2E_BASE_URL');
  const api = origin('E2E_API_URL');
  const auth = origin('E2E_SUPABASE_URL');
  if (new Set([web, api, auth]).size !== 3) throw new Error('E2E origins must be distinct');
  return {
    web,
    api,
    auth,
    anonKey: required('E2E_SUPABASE_ANON_KEY'),
    serviceKey: required('E2E_SUPABASE_SERVICE_ROLE_KEY'),
  };
}

export function previewDirectory() {
  if (process.env.E2E_ERROR_REPORTS === '1') return '.turbo/error-reports/live';
  return process.env.E2E_PWA_UPDATE === '1' ? '.turbo/task-106/live' : 'dist';
}
