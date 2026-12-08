// Capacitor köprüsü. Uygulama yerel (Android/iOS) çalışırken window.Capacitor
// yerel katman tarafından enjekte edilir; paketleyici (bundler) gerekmez.
export const isNative = () => !!window.Capacitor?.isNativePlatform?.();

export function plugin(name) {
  const C = window.Capacitor;
  if (!C || !isNative()) return null;
  return C.Plugins?.[name] || C.registerPlugin?.(name) || null;
}
