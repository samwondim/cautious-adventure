/** The theme cookie. Read on the server so the page renders in the right theme with no flash. */
export const THEME_COOKIE = 'origin_theme';
/** The key the legacy report pages kept the theme under in localStorage. Read once, then removed (see ThemeBootstrap). */
export const LEGACY_THEME_KEY = 'originReportTheme';
export type Theme = 'dark' | 'light';

export const parseTheme = (value: string | null | undefined): Theme => (value === 'light' ? 'light' : 'dark');
