import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { parseRoomInviteFromUrl, resumeSaved } from './network/syncProtocol';

const invite = parseRoomInviteFromUrl();
if (invite.roomId) resumeSaved(invite.roomId, invite.region);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
