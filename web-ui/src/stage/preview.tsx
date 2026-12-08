// Dev-only preview of the Agent Stage. Open http://localhost:5173/stage-preview.html while `npm run dev` runs.
// Not imported by the app and not part of the production build.
import React from 'react';
import ReactDOM from 'react-dom/client';
import '../index.css';
import AgentStage from './AgentStage';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <div className="mx-auto max-w-[1440px] p-4">
    <AgentStage />
  </div>,
);
