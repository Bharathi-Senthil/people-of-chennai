import '@fontsource/big-shoulders-display/800';
import '@fontsource/big-shoulders-display/900';
import '@fontsource-variable/dm-sans';
import './styles.css';
import { App } from './app';

const stage = document.getElementById('stage')!;
const app = new App(stage);
// Make sure the display font is ready before canvas signs are drawn.
document.fonts.load('800 44px "Big Shoulders Display"').finally(() => app.start());

if (import.meta.env.DEV) (window as unknown as { __app: App }).__app = app;
// For the smoke test: a snapshot of the player and camera; 'beside', 'platform' and 'stop' first put them next to a vehicle, a waiting train at a bus stop, by security at the airport, on a suburban platform or in front of someone; 'climb' and 'land' skip ahead in a flight.
(window as unknown as { __poc: (ask?: 'beside' | 'platform' | 'stop' | 'gate' | 'climb' | 'land' | 'halt' | 'person') => object }).__poc = (ask) => {
  if (ask === 'beside') app.standBesideVehicle();
  else if (ask) app.standAt(ask);
  return app.snapshot();
};
