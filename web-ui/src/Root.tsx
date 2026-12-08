import React, { useEffect, useState } from 'react';
import App from './App';
import TriageHome from './triage/TriageHome';
import AgentStage from './stage/AgentStage';
import Screening from './triage/Screening';
import Track1 from './triage/Track1';

// Default screen is Track 1 (live case-manager API). #/simple = offline bundle triage workspace. #/full = the detailed view, #/agents = Agents, #/screening = screening-day planner.
export default function Root() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const f = () => setHash(window.location.hash);
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  if (hash === '#/full') return <><a href="#/" className="fixed bottom-3 right-3 z-50 rounded bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white">Simple view</a><App /></>;
  if (hash === '#/agents')
    return (
      <div className="mx-auto max-w-[1440px] p-4">
        <a href="#/" className="mb-3 inline-block text-sm text-teal-800 underline">← Back to triage</a>
        <AgentStage />
      </div>
    );
  if (hash === '#/screening') return <Screening />;
  if (hash === '#/simple') return <TriageHome />;
  return <Track1 />;
}
