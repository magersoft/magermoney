/**
 * The two faces, served from the app's own origin: no third party learns who
 * opened it, and the service worker keeps them for the times there is no network.
 *
 * The trimmed Golos comes after the package on purpose, see `golos/golos.css`.
 * The mono face draws currency codes and figures, so its Latin at one weight is
 * all it needs; a Cyrillic word set in it is drawn by Golos (`--font-mono`).
 */
import '@fontsource-variable/golos-text';
import './golos/golos.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
