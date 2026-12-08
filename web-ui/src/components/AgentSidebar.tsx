import React, { useMemo, useState } from 'react';
import {
  AlertOctagon,
  Bot,
  Check,
  Code2,
  Copy,
  Database,
  PanelRightClose,
  PanelRightOpen,
  Send,
  Settings,
  Sparkles,
} from 'lucide-react';
import type {
  AgentBriefJson,
  CandidatePathwayOption,
  ReferralChain,
  StateBundle,
} from '../types';
import {
  adaptStateDeltaBriefToAgentBrief,
  parseAdkRunEvents,
  type AgentSourceBadge,
  type ParsedErrorEventRow,
  type ParsedToolCallRow,
} from '../lib/adkEventParser';
import { MODELLED_COUNTERFACTUAL_RULE, rankCoordinatorsByModelledImpact } from '../lib/modelRule';
import { getUiCopy, type UiLang } from '../lib/i18n';
import { AdkToolTraceList } from './AdkToolTraceList';
import mockRunEvents from '../mocks/mock_run_events.json';
import mockRunEventsError from '../mocks/mock_run_events_error.json';

interface SidebarMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  sourceBadge: AgentSourceBadge;
  toolRows?: ParsedToolCallRow[];
  errorRows?: ParsedErrorEventRow[];
  hasBriefDelta?: boolean;
}

interface AgentSidebarProps {
  isOpen: boolean;
  onToggle: () => void;
  lang: UiLang;
  stateData: StateBundle;
  selectedChain: ReferralChain;
  selectedOption: CandidatePathwayOption | null;
  adkUrl: string;
  appName: string;
  onSaveConfig: (url: string, appName: string) => void;
  onApplyAgentBrief: (brief: AgentBriefJson) => void;
}

const MAPS_MCP_SNIPPET = `import os
from google.adk.tools.mcp_tool import McpToolset, StreamableHTTPConnectionParams

# Maps Grounding Lite / Maps Experience agent tools (DRIVE & WALK only; no transit)
google_maps_mcp = McpToolset(
    connection_params=StreamableHTTPConnectionParams(
        url="https://mapstools.googleapis.com/mcp",
        headers={"X-Goog-Api-Key": os.environ["MAPS_API_KEY"]},
    )
)`;

function stripSyntheticTag(name: string): string {
  return name.replace(/\s*\[Synthetic\]\s*/gi, '').trim();
}

/**
 * Persistent collapsible right-hand ADK Agent sidebar (R8-compliant):
 * - Visible source badge on every assistant answer (`live agent` / `MOCK (MS sample data)` / `precomputed`).
 * - Paired `functionCall`/`functionResponse` tool-call rows + error event rows via `AdkToolTraceList`.
 * - Reads answer from last `author !== "brief_agent"` text event and brief strictly from `actions.stateDelta.brief`.
 * - Never fabricates `maps_mcp_*` numbers in preview mode; consistent with R3b & R4b rules.
 */
export const AgentSidebar: React.FC<AgentSidebarProps> = ({
  isOpen,
  onToggle,
  lang,
  stateData,
  selectedChain,
  selectedOption,
  adkUrl,
  appName,
  onSaveConfig,
  onApplyAgentBrief,
}) => {
  const copy = getUiCopy(lang);
  const [tab, setTab] = useState<'chat' | 'setup'>('chat');
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [draftUrl, setDraftUrl] = useState(adkUrl);
  const [draftApp, setDraftApp] = useState(appName);
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  React.useEffect(() => {
    setDraftUrl(adkUrl);
    setDraftApp(appName);
  }, [adkUrl, appName]);

  const topHub = useMemo(
    () => rankCoordinatorsByModelledImpact(stateData.coordinator_audit)[0] ?? null,
    [stateData.coordinator_audit]
  );

  const [messages, setMessages] = useState<SidebarMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      sourceBadge: 'precomputed',
      text: `Ready for ${stateData.state_name} Part C triage (${selectedChain.case_chain_id}).\n• Live ADK: paste Cloud Run URL in Setup.\n• Demo/QA: click "Load Mock Trace" or "Test Error Row" to inspect paired GQL + SQL tool calls and error handling.`,
    },
  ]);

  const handleLoadFixture = (kind: 'ok' | 'error') => {
    const raw = kind === 'ok' ? mockRunEvents : mockRunEventsError;
    const parsed = parseAdkRunEvents(raw, 'MOCK (MS sample data)');

    // Note: MS mock fixture uses Mississippi IDs; do not switch NY state unexpectedly unless user asks,
    // just display the parsed trace and surface brief presence cleanly.
    const adapted = adaptStateDeltaBriefToAgentBrief(parsed.stateDeltaBrief);

    setMessages((prev) => [
      ...prev,
      {
        id: `u-mock-${Date.now()}`,
        role: 'user',
        sourceBadge: parsed.sourceBadge,
        text:
          kind === 'ok'
            ? 'Run R8 mock fixture (mock_run_events.json — MS sample)'
            : 'Run R8 error fixture (mock_run_events_error.json)',
      },
      {
        id: `a-mock-${Date.now() + 1}`,
        role: 'assistant',
        sourceBadge: parsed.sourceBadge,
        text: parsed.answerText,
        toolRows: parsed.toolRows,
        errorRows: parsed.errorRows,
        hasBriefDelta: Boolean(adapted),
      },
    ]);
  };

  const buildPrecomputedReply = (promptText: string): string => {
    if (!selectedOption) {
      return `Precomputed Summary for ${selectedChain.case_chain_id}:\n\n• Route status: no route selected.\n• Top modelled hub in ${stateData.state_code}: ${topHub?.provider_id ?? 'N/A'} (${
        topHub
          ? `would rescue +${topHub.counterfactual_rescued_episodes} episodes and cut ${topHub.counterfactual_child_days_saved} child-days under this model`
          : 'none'
      }). ${MODELLED_COUNTERFACTUAL_RULE}`;
    }

    const evalName = stripSyntheticTag(selectedOption.evalHub.name);
    const vendorName = stripSyntheticTag(selectedOption.therapyVendor.name);
    const days = selectedOption.totalExpectedDays;
    const evalKm = selectedOption.evalTravel.distanceKm;
    const evalDrive = selectedOption.evalTravel.driveMinutes;
    const transitSummary =
      selectedOption.evalTravel.transitAvailable && selectedOption.evalTravel.transitMinutes !== null
        ? `${selectedOption.evalTravel.transitModeLabel} (~${selectedOption.evalTravel.transitMinutes} min — Estimate, not from Maps MCP)`
        : 'No direct local transit modelled (Estimate, not from Maps MCP)';

    const isMapsQuery =
      promptText.toLowerCase().includes('map') ||
      promptText.toLowerCase().includes('transit') ||
      promptText.toLowerCase().includes('distance');

    const isRealBridgeAssumption =
      Boolean(selectedOption.bridgeTag) &&
      selectedOption.bridgeTag !== 'Fallback route (filters relaxed)';
    const bridgeSuffix = isRealBridgeAssumption
      ? ` (includes ${selectedOption.bridgeTag}; assumption: not in the dataset; coordinator must confirm with the lead agency)`
      : '';

    if (isMapsQuery) {
      return `Precomputed Access Summary (${selectedChain.case_chain_id}):\n• Best access: ${selectedOption.evalTravel.recommendedModeLabel}\n• Public transit: ${transitSummary}\n• Driving: ${evalKm} km (~${evalDrive} min — Estimate; Maps Grounding Lite supplies DRIVE/WALK only when live)\n• Modelled route total: ${days} days (modelled from node medians)${bridgeSuffix}`;
    }

    return `Precomputed Triage Summary (${selectedChain.case_chain_id}):\n1. Observed chain: ${selectedChain.total_wait_days}d across ${selectedChain.total_hops} hops (${selectedChain.fax_hops} paper-fax).\n2. Modelled route: ${days}d (modelled from node medians) via ${selectedOption.evalHub.provider_id} (${evalName} [Synthetic]) → ${selectedOption.therapyVendor.provider_id} (${vendorName} [Synthetic])${bridgeSuffix}.\n3. Top modelled hub in ${stateData.state_code}: ${topHub?.provider_id ?? 'N/A'} would rescue +${topHub?.counterfactual_rescued_episodes ?? 0} episodes and cut ${topHub?.counterfactual_child_days_saved ?? 0} child-days under this model. (${MODELLED_COUNTERFACTUAL_RULE})`;
  };

  const handleSend = async (promptOverride?: string) => {
    const query = (promptOverride ?? input).trim();
    if (!query || loading) return;

    const liveMode = Boolean(adkUrl.trim());
    setMessages((prev) => [
      ...prev,
      {
        id: `u-${Date.now()}`,
        role: 'user',
        sourceBadge: liveMode ? 'live agent' : 'precomputed',
        text: query,
      },
    ]);
    setInput('');
    setLoading(true);

    try {
      if (liveMode) {
        const base = adkUrl.trim().replace(/\/+$/, '');
        let activeSession = sessionId;

        if (!activeSession) {
          const sessRes = await fetch(
            `${base}/apps/${encodeURIComponent(appName)}/users/coordinator_01/sessions`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({}),
            }
          );
          if (!sessRes.ok) throw new Error(`ADK session HTTP ${sessRes.status}`);
          const sessJson = await sessRes.json();
          activeSession = sessJson.id || sessJson.session_id || `sess_${Date.now()}`;
          setSessionId(activeSession);
        }

        const runRes = await fetch(`${base}/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            app_name: appName,
            user_id: 'coordinator_01',
            session_id: activeSession,
            new_message: { role: 'user', parts: [{ text: query }] },
          }),
        });
        if (!runRes.ok) throw new Error(`ADK /run HTTP ${runRes.status}`);
        const events = await runRes.json();

        // Strictly R8: parse paired tool rows, error rows, last non-brief_agent text, and actions.stateDelta.brief
        const parsed = parseAdkRunEvents(events, 'live agent');
        const adapted = adaptStateDeltaBriefToAgentBrief(parsed.stateDeltaBrief);
        if (adapted) onApplyAgentBrief(adapted);

        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            sourceBadge: parsed.sourceBadge,
            text: parsed.answerText,
            toolRows: parsed.toolRows,
            errorRows: parsed.errorRows,
            hasBriefDelta: Boolean(adapted),
          },
        ]);
      } else {
        await new Promise((r) => setTimeout(r, 250));
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            sourceBadge: 'precomputed',
            text: buildPrecomputedReply(query),
          },
        ]);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown ADK error';
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          sourceBadge: 'live agent',
          text: `ADK request failed (${msg}). Confirm the server runs with --allow_origins="*" or clear the URL in Setup.`,
          errorRows: [
            {
              eventId: `net-${Date.now()}`,
              author: 'adk_client',
              errorCode: 'ADK_REQUEST_ERROR',
              errorMessage: msg,
            },
          ],
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  // Collapsed slim right rail
  if (!isOpen) {
    return (
      <aside className="hidden lg:flex lg:sticky lg:top-[76px] lg:h-[calc(100vh-96px)] lg:w-12 lg:shrink-0 lg:flex-col lg:items-center lg:gap-3 lg:rounded-2xl lg:border lg:border-slate-200 lg:bg-white lg:py-3 lg:shadow-sm">
        <button
          type="button"
          onClick={onToggle}
          title={copy.agentSidebarTitle}
          className="flex flex-col items-center gap-1.5 rounded-xl bg-slate-900 px-2 py-2.5 text-white transition hover:bg-indigo-700"
        >
          <PanelRightOpen className="h-4 w-4" />
          <Bot className="h-4 w-4 text-indigo-300" />
          <span className="text-[9px] font-bold uppercase tracking-wider [writing-mode:vertical-rl]">
            {copy.agentExpand}
          </span>
        </button>
        <span
          className={`h-2.5 w-2.5 rounded-full ${adkUrl.trim() ? 'bg-emerald-500' : 'bg-amber-400'}`}
          title={adkUrl.trim() ? 'Live ADK configured' : 'Precomputed / Mock mode'}
        />
      </aside>
    );
  }

  const quickPrompts = [
    `Compare DRIVE/WALK (Maps Grounding Lite) vs local transit estimate for ${selectedChain.case_chain_id}`,
    `Which intake coordinator hub in ${stateData.state_code} would cut the most child-days under the modelled rule if upgraded from paper fax?`,
  ];

  return (
    <aside className="flex h-[calc(100vh-96px)] min-h-[580px] w-full flex-col rounded-2xl border border-slate-200 bg-white shadow-sm lg:sticky lg:top-[76px] lg:w-[340px] lg:shrink-0 xl:w-[360px]">
      {/* Sidebar Header */}
      <div className="flex items-center justify-between border-b border-slate-200 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <Bot className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-xs font-bold text-slate-900">{copy.agentSidebarTitle}</h3>
            <p className="text-[10px] text-slate-500">
              {adkUrl.trim() ? 'Live ADK Endpoint' : 'Precomputed / R8 Mock Ready'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setTab(tab === 'chat' ? 'setup' : 'chat')}
            className={`rounded-lg p-1.5 text-xs transition ${
              tab === 'setup'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'
            }`}
            title="ADK & Maps MCP Setup"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggle}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            title={copy.agentCollapse}
          >
            <PanelRightClose className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {tab === 'chat' ? (
        <>
          {/* Compact R8 Mock + Quick Prompt Controls */}
          <div className="border-b border-slate-100 bg-slate-50/90 px-3 py-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleLoadFixture('ok')}
                className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-[10px] font-bold text-amber-900 transition hover:bg-amber-100"
              >
                <Database className="h-3 w-3" />
                <span>{copy.loadMockTrace}</span>
              </button>
              <button
                type="button"
                onClick={() => handleLoadFixture('error')}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 text-[10px] font-bold text-rose-800 transition hover:bg-rose-100"
              >
                <AlertOctagon className="h-3 w-3" />
                <span>{copy.loadErrorTrace}</span>
              </button>
            </div>

            <div className="mt-2 space-y-1">
              {quickPrompts.map((qp) => (
                <button
                  key={qp}
                  type="button"
                  onClick={() => handleSend(qp)}
                  className="flex w-full items-start gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1 text-left text-[10px] font-medium leading-snug text-slate-700 hover:border-indigo-300 hover:bg-indigo-50/40"
                >
                  <Sparkles className="mt-0.5 h-3 w-3 shrink-0 text-indigo-500" />
                  <span className="line-clamp-2">{qp}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Messages Stream */}
          <div className="thin-scroll flex-1 space-y-3 overflow-y-auto p-3">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[96%] whitespace-pre-line rounded-xl px-3 py-2 text-[11px] leading-relaxed ${
                    m.role === 'user'
                      ? 'bg-slate-900 text-white'
                      : 'border border-slate-200 bg-slate-50 text-slate-800'
                  }`}
                >
                  {m.text}
                </div>

                {m.role === 'assistant' && (
                  <div className="w-full">
                    <AdkToolTraceList
                      sourceBadge={m.sourceBadge}
                      toolRows={m.toolRows ?? []}
                      errorRows={m.errorRows ?? []}
                    />
                    {m.hasBriefDelta && (
                      <div className="mt-1 font-mono text-[10px] font-semibold text-emerald-700">
                        actions.stateDelta.brief parsed
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
            {loading && (
              <div className="inline-flex items-center gap-2 rounded-lg border border-indigo-100 bg-indigo-50 px-2.5 py-1.5 text-[11px] text-indigo-700">
                <span className="h-2 w-2 animate-ping rounded-full bg-indigo-600" />
                Querying ADK...
              </div>
            )}
          </div>

          {/* Input Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
            className="flex items-center gap-1.5 border-t border-slate-200 p-2.5"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={copy.agentPlaceholder}
              className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs focus:border-indigo-500 focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="inline-flex items-center justify-center rounded-lg bg-indigo-600 p-2 text-white transition hover:bg-indigo-700 disabled:opacity-40"
              aria-label="Send message"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        </>
      ) : (
        <div className="thin-scroll flex-1 space-y-3 overflow-y-auto p-3.5 text-xs">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <h4 className="font-bold text-slate-900">ADK Cloud Run Endpoint</h4>
            <div className="mt-2 space-y-2">
              <div>
                <label className="block text-[10px] font-semibold text-slate-600">ADK Base URL</label>
                <input
                  type="url"
                  value={draftUrl}
                  onChange={(e) => setDraftUrl(e.target.value)}
                  placeholder="https://your-adk-service-uc.a.run.app"
                  className="mt-0.5 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-mono text-[11px]"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-600">App Name</label>
                <input
                  type="text"
                  value={draftApp}
                  onChange={(e) => setDraftApp(e.target.value)}
                  placeholder="agent"
                  className="mt-0.5 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-mono text-[11px]"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  onSaveConfig(draftUrl, draftApp || 'agent');
                  setSessionId(null);
                  setTab('chat');
                }}
                className="w-full rounded-lg bg-slate-900 py-1.5 text-xs font-bold text-white hover:bg-indigo-700"
              >
                Save &amp; Return
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 font-bold text-indigo-950">
                <Code2 className="h-3.5 w-3.5 text-indigo-600" />
                Maps Grounding Lite MCP
              </span>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(MAPS_MCP_SNIPPET);
                    setCopiedSnippet(true);
                    window.setTimeout(() => setCopiedSnippet(false), 1600);
                  } catch {
                    // ignore
                  }
                }}
                className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-indigo-700"
              >
                {copiedSnippet ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copiedSnippet ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="mt-2 overflow-x-auto rounded-lg bg-slate-900 p-2.5 font-mono text-[9.5px] leading-relaxed text-indigo-100">
              {MAPS_MCP_SNIPPET}
            </pre>
            <p className="mt-1.5 text-[10px] text-slate-600">
              Supplies <strong>DRIVE</strong> and <strong>WALK</strong> only (no transit). Transit stays labelled{' '}
              <span className="font-mono">Estimate (not from Maps MCP)</span>.
            </p>
          </div>
        </div>
      )}
    </aside>
  );
};
