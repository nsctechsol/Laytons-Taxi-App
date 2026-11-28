/**
 * Hide the native (Android) launch splash.
 *
 * Capacitor's splash has `launchAutoHide` enabled, but hiding it explicitly as
 * soon as the first React screen paints avoids a second of dead time — and it
 * matters now that the app can open on the customer or the role chooser screen,
 * not only on the driver splash.
 */
export async function hideNativeSplash(): Promise<void> {
  try {
    const { SplashScreen } = await import('@capacitor/splash-screen');
    await SplashScreen.hide({ fadeOutDuration: 220 });
  } catch {
    // plugin unavailable (plain browser build) - nothing to do
  }
}
