// Background GPS for navigation. This MUST be imported at app entry so the
// task is defined before Android restarts the process for a location update.
// Uses expo-location + a foreground service (persistent notification), which
// is the Android-sanctioned way to keep guidance alive with the screen off.
import * as TaskManager from 'expo-task-manager';
import * as Location from 'expo-location';

export const NAV_LOCATION_TASK = 'roadmate-navigation-location';

type Listener = (loc: Location.LocationObject) => void;
const listeners = new Set<Listener>();
export const onBackgroundLocation = (fn: Listener) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

TaskManager.defineTask(NAV_LOCATION_TASK, async ({ data, error }) => {
  if (error) return;
  const locations = (data as { locations?: Location.LocationObject[] })?.locations ?? [];
  for (const loc of locations) listeners.forEach((fn) => fn(loc));
  // TODO(next stage): persist latest fix to SQLite for session recovery,
  // evaluate alert geofences here and speak via expo-speech when navigating.
});

export async function startBackgroundNavigation(): Promise<boolean> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') return false;
  const bg = await Location.requestBackgroundPermissionsAsync();
  if (bg.status !== 'granted') return false;
  const already = await Location.hasStartedLocationUpdatesAsync(NAV_LOCATION_TASK);
  if (!already) {
    await Location.startLocationUpdatesAsync(NAV_LOCATION_TASK, {
      accuracy: Location.Accuracy.BestForNavigation,
      distanceInterval: 5,
      timeInterval: 1000,
      showsBackgroundLocationIndicator: true,
      foregroundService: {
        notificationTitle: 'ROADMate đang dẫn đường',
        notificationBody: 'Chạm để quay lại ứng dụng',
        notificationColor: '#22c55e',
      },
    });
  }
  return true;
}

export async function stopBackgroundNavigation(): Promise<void> {
  if (await Location.hasStartedLocationUpdatesAsync(NAV_LOCATION_TASK)) {
    await Location.stopLocationUpdatesAsync(NAV_LOCATION_TASK);
  }
}
