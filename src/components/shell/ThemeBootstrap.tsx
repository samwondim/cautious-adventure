import { LEGACY_THEME_KEY, THEME_COOKIE } from '@/lib/theme';

/**
 * The legacy report pages kept the theme in localStorage under `originReportTheme`. Until the browser has the new
 * cookie, this tiny script (rendered only then) moves the old choice into the cookie once, applies it before the
 * first paint, and removes the old key.
 */
export function ThemeBootstrap() {
  const script = `(function(){try{var t=localStorage.getItem(${JSON.stringify(LEGACY_THEME_KEY)});if(t==='light'||t==='dark'){document.documentElement.setAttribute('data-theme',t);document.cookie=${JSON.stringify(THEME_COOKIE)}+'='+t+'; Path=/; Max-Age=31536000; SameSite=Lax';}localStorage.removeItem(${JSON.stringify(LEGACY_THEME_KEY)});}catch(e){}})();`;
  return <script dangerouslySetInnerHTML={{ __html: script }} />;
}
