/** Public API of the profile module. */
export { greetingName, LOCALES, type Locale } from './domain/profile';
export { useProfile } from './application/use-profile';
export { useProfileLanguage } from './application/use-profile-language';
export { default as LanguageSwitch } from './ui/LanguageSwitch.vue';
export { default as ProfileAvatar } from './ui/ProfileAvatar.vue';
export { default as SettingsPage } from './ui/SettingsPage.vue';

export { PROFILE_KEY } from './application/mutation-defaults';
