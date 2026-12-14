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
// Read-only snapshot for the smoke test (player position/speed, camera distance).
(window as unknown as { __poc: () => object }).__poc = () => app.snapshot();
