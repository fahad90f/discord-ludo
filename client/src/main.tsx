import '@fontsource-variable/exo-2';
import '@fontsource-variable/orbitron';
import './styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { apiBase, identify, insideDiscord } from './lib/discord';
import { connect } from './lib/net';
import { getState, receive, setState } from './lib/store';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Leaves a line in the server log saying the game's code started, and where.
// It carries nothing about the player.
fetch(`${apiBase}/api/health?boot=${insideDiscord ? 'discord' : 'web'}`).catch(() => {});

// Sign in (through Discord when running as an Activity) and join the room.
identify()
  .then((identity) => {
    setState({ status: 'connecting' });
    connect(identity);
  })
  .catch((error: unknown) => {
    console.error(error);
    setState({
      status: 'error',
      error: error instanceof Error ? error.message : 'Could not start the game.',
    });
  });

// In development, expose the store so a state can be staged from the console:
// __ludo.receive({ type: 'state', room, events }) plays events like the server's.
if (import.meta.env.DEV) {
  Object.assign(window, { __ludo: { getState, setState, receive } });
}
