import React, { useState } from 'react';
import {
  Bot,
  Check,
  Code2,
  Copy,
  MapPin,
  Send,
  Settings,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  AgentBriefJson,
  CandidatePathwayOption,
  ReferralChain,
  StateBundle,
} from '../types';
import { cleanOrgName, isRealBridgeAssumption } from '../lib/routingEngine';
import { MODELLED_COUNTERFACTUAL_RULE, rankCoordinatorsByModelledImpact } from '../lib/modelRule';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  briefJson?: AgentBriefJson | null;
  source: 'adk_live' | 'local_preview';
}

interface AgentDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  stateData: StateBundle;
  selectedChain: ReferralChain;
  selectedOption: CandidatePathwayOption | null;
  adkUrl: string;
  appName: string;
  onSaveConfig: (url: string, appName: string) => void;
  onApplyAgentBrief: (brief: AgentBriefJson) => void;
}

const MAPS_MCP_SNIPPET = `import os
from google.adk.agents import Agent
from google.adk.tools.mcp_tool import McpToolset, StreamableHTTPConnectionParams

# Official Maps Grounding Lite / Maps Experience agent tools
# Requires a Google Cloud project with Maps Grounding Lite API enabled + API key or OAuth.
google_maps_mcp = McpToolset(
    connection_params=StreamableHTTPConnectionParams(
        url="https://mapstools.googleapis.com/mcp",
        headers={"X-Goog-Api-Key": os.environ["MAPS_API_KEY"]},
    )
)

# Add google_maps_mcp alongside BigQuery MCP + custom ISO GQL graph tools
# Tools exposed: compute_routes (supplies DRIVE and WALK only — does NOT return public-transit times), search_places`;

function extractBriefJson(text: string): AgentBriefJson | null {
  const match = text.match(/```brief_json\s*([\s\S]*?)```/i);
  if (!match) return null;
  try {
    return JSON.parse(match[1].trim()) as AgentBriefJson;
  } catch {
    return null;
  }
}

export const AgentDrawer: React.FC<AgentDrawerProps> = ({
  isOpen,
  onClose,
  stateData,
  selectedChain,
  selectedOption,
  adkUrl,
  appName,
  onSaveConfig,
  onApplyAgentBrief,
}) => {
  const [tab, setTab] = useState<'chat' | 'setup'>('chat');
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [draftUrl, setDraftUrl] = useState(adkUrl);
  const [draftApp, setDraftApp] = useState(appName);
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      source: 'local_preview',
      text: `Hi Coordinator — I'm connected to the **${stateData.state_name} IDEA Part C Referral Graph** & **Maps Grounding Lite / Maps Experience agent tools** contract.\n\nClick any quick prompt below to trace **${selectedChain.case_chain_id}**, check **DRIVE/WALK** travel via Maps Grounding Lite MCP (\`compute_routes\` supplies DRIVE and WALK only; public transit stays a local \`Estimate (not from Maps MCP)\`), or run a live query once your ADK Cloud Run URL is pasted in the **Setup** tab.`,
    },
  ]);

  if (!isOpen) return null;

  const buildLocalPreviewReply = (promptText: string): { text: string; brief: AgentBriefJson } => {
    const topHub = rankCoordinatorsByModelledImpact(stateData.coordinator_audit)[0];

    const brief: AgentBriefJson = {
      state_code: stateData.state_code,
      diagnosed_breach_chain_id: selectedChain.case_chain_id,
      top_bounce_hub_id: topHub?.provider_id,
      recommended_route: {
        total_expected_days: selectedOption?.totalExpectedDays,
        bilingual_verified: selectedOption?.bilingualVerified ?? false,
        medicaid_verified: selectedOption?.medicaidVerified ?? false,
        zero_vehicle_alert: selectedOption?.zeroVehicleGuardrail ?? false,
        provider_sequence: selectedOption
          ? [
              selectedOption.clinic.provider_id,
              selectedOption.coordinator.provider_id,
              selectedOption.evalHub.provider_id,
              selectedOption.therapyVendor.provider_id,
            ]
          : [],
      },
      counterfactual_fix: topHub
        ? {
            target_hub_id: topHub.provider_id,
            intervention: `Upgrade paper_fax to ehr_electronic_portal (${MODELLED_COUNTERFACTUAL_RULE})`,
            rescued_episodes: topHub.counterfactual_rescued_episodes,
            child_days_saved: topHub.counterfactual_child_days_saved,
          }
        : undefined,
    };

    const isMapsQuery =
      promptText.toLowerCase().includes('map') ||
      promptText.toLowerCase().includes('transit') ||
      promptText.toLowerCase().includes('distance');

    if (!selectedOption) {
      const noRouteText = isMapsQuery
        ? `**Travel Access Check for \`${selectedChain.case_chain_id}\` (Local Preview):**\n\n• **Origin Tract:** \`${selectedChain.child_home_tract_geoid}\` (${selectedChain.county_name}, ${selectedChain.tract_no_vehicle_pct}% zero-vehicle)\n• **Route Status:** \`no route selected\``
        : `**Agent Quickest Fix & Solution for \`${selectedChain.case_chain_id}\` (${stateData.state_name}):**\n\n1. **Delay Forensics:** Current chain loses **${selectedChain.total_wait_days} days** across ${selectedChain.total_hops} hops (${selectedChain.fax_hops} paper-fax leg${selectedChain.fax_hops === 1 ? '' : 's'}${selectedChain.had_bounce ? ' + re-referral bounce' : ''}).\n2. **Quickest Viable Solution (even if imperfect):** \`no route selected\`.\n3. **Top Systemic Effort in ${stateData.state_code}:** Upgrading \`${topHub?.provider_id}\` (${topHub ? cleanOrgName(topHub.name) : ''}) from \`paper_fax\` to e-portal would rescue under this model **${topHub?.counterfactual_rescued_episodes} episodes** and cut **${topHub?.counterfactual_child_days_saved} child-days** (${MODELLED_COUNTERFACTUAL_RULE}).`;
      return { text: noRouteText, brief };
    }

    const evalName = cleanOrgName(selectedOption.evalHub.name);
    const vendorName = cleanOrgName(selectedOption.therapyVendor.name);
    const days = selectedOption.totalExpectedDays;
    const evalKm = selectedOption.evalTravel.distanceKm;
    const evalDrive = selectedOption.evalTravel.driveMinutes;
    const transitSummary = selectedOption.evalTravel.transitAvailable
      ? `${selectedOption.evalTravel.transitModeLabel} (~${selectedOption.evalTravel.transitMinutes} min) — Estimate (not from Maps MCP)`
      : 'No direct rural bus route — Estimate (not from Maps MCP)';
    const accessDate = selectedOption.timeline[3]?.calendarDate ?? `Day ${days}`;
    const bridgeSuffix = isRealBridgeAssumption(selectedOption.bridgeTag)
      ? ` (includes ${selectedOption.bridgeTag}; assumption: not in the dataset; coordinator must confirm with the lead agency)`
      : '';

    const text = isMapsQuery
      ? `**Travel Access Check for \`${selectedChain.case_chain_id}\` (Local Preview):**\n\n• **Origin Tract:** \`${selectedChain.child_home_tract_geoid}\` (${selectedChain.county_name}, ${selectedChain.tract_no_vehicle_pct}% zero-vehicle)\n• **Best Access Mode:** **${selectedOption.evalTravel.recommendedModeLabel}**\n• **Driving / Walking (Maps Grounding Lite MCP supplies DRIVE and WALK only):** Local preview estimate ${evalKm} km (~${evalDrive} min drive)\n• **Public Transit — Estimate (not from Maps MCP):** ${transitSummary}\n• **Why Driving May Not Be Best:** ${selectedOption.evalTravel.whyNotDriving}\n• **Accessible Timeline:** Intake Day ${selectedOption.steps[0].cumulativeDays} → Eval Day ${selectedOption.steps[1].cumulativeDays} → Initial IFSP by **${accessDate} (Day ${days})**, modelled **${selectedOption.delayBreakdown.netDaysSaved}d** shorter than the observed chain.`
      : `**Agent Quickest Fix & Solution for \`${selectedChain.case_chain_id}\` (${stateData.state_name}):**\n\n1. **Delay Forensics:** Current chain loses **${selectedChain.total_wait_days} days** across ${selectedChain.total_hops} hops (${selectedChain.fax_hops} paper-fax leg${selectedChain.fax_hops === 1 ? '' : 's'}${selectedChain.had_bounce ? ' + re-referral bounce' : ''}).\n2. **Quickest Viable Solution (even if imperfect):** **${days} days** (IFSP by **${accessDate}**) via **${evalName}** → **${vendorName}** (100% [Synthetic]). Best transport: **${selectedOption.evalTravel.recommendedModeLabel}**${bridgeSuffix}.\n3. **Top Systemic Effort in ${stateData.state_code}:** Upgrading \`${topHub?.provider_id}\` (${topHub ? cleanOrgName(topHub.name) : ''}) from \`paper_fax\` to e-portal would rescue under this model **${topHub?.counterfactual_rescued_episodes} episodes** and cut **${topHub?.counterfactual_child_days_saved} child-days** (${MODELLED_COUNTERFACTUAL_RULE}).\n\n*(Click "Click In: Timeline, Transit & Delay Details" on any option card for full breakdown!)*`;

    return { text, brief };
  };

  const handleSend = async (promptOverride?: string) => {
    const query = (promptOverride ?? input).trim();
    if (!query || loading) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: query,
      source: adkUrl ? 'adk_live' : 'local_preview',
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    try {
      if (adkUrl.trim()) {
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
          if (!sessRes.ok) throw new Error(`ADK session error (${sessRes.status})`);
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
            new_message: {
              role: 'user',
              parts: [{ text: query }],
            },
          }),
        });
        if (!runRes.ok) throw new Error(`ADK /run error (${runRes.status})`);
        const events = await runRes.json();
        const textParts: string[] = [];
        if (Array.isArray(events)) {
          for (const ev of events) {
            const parts = ev?.content?.parts;
            if (Array.isArray(parts)) {
              for (const p of parts) {
                if (typeof p?.text === 'string' && p.text.trim()) textParts.push(p.text);
              }
            }
          }
        }
        const replyText = textParts.join('\n\n') || 'Agent completed with empty text response.';
        const parsed = extractBriefJson(replyText);
        if (parsed) onApplyAgentBrief(parsed);

        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            text: replyText,
            briefJson: parsed,
            source: 'adk_live',
          },
        ]);
      } else {
        // Zero-block local preview mode (never claims Maps MCP verification without a live call)
        await new Promise((r) => setTimeout(r, 450));
        const { text, brief } = buildLocalPreviewReply(query);
        onApplyAgentBrief(brief);
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            text,
            briefJson: brief,
            source: 'local_preview',
          },
        ]);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          source: 'local_preview',
          text: `Could not reach ADK server (${msg}). Make sure your ADK service runs with \`--allow_origins="*"\`, or clear the URL in Setup to use local preview mode.`,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const quickPrompts = [
    `Check DRIVE/WALK via Maps Grounding Lite MCP (transit shown as local estimate, not from Maps MCP) for ${selectedChain.case_chain_id} (${selectedChain.county_name}, ${selectedChain.tract_no_vehicle_pct}% no-car)`,
    `Even if no perfect option exists, what is the quickest fix and exact accessible timeline for ${selectedChain.case_chain_id}?`,
    `In ${stateData.state_code}, which intake coordinator hub would cut the most child-days under the modelled rule if upgraded from paper fax?`,
  ];

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[1px]">
      <div className="flex h-full w-full max-w-lg flex-col bg-white shadow-2xl">
        {/* Drawer Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-600 text-white">
              <Bot className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">ADK Agent + Maps Grounding Lite MCP</h3>
              <p className="text-[11px] text-slate-500">
                {adkUrl ? `Connected: ${adkUrl}` : 'Local Preview Mode · Paste Cloud Run URL in Setup'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setTab(tab === 'chat' ? 'setup' : 'chat')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                tab === 'setup'
                  ? 'bg-indigo-600 text-white'
                  : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Settings className="h-3.5 w-3.5" />
              <span>{tab === 'setup' ? 'Back to Chat' : 'Setup & MCP'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              aria-label="Close drawer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {tab === 'chat' ? (
          <>
            {/* Quick Context Prompts */}
            <div className="border-b border-slate-100 bg-slate-50 px-4 py-2.5">
              <div className="mb-1.5 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                <Sparkles className="h-3 w-3 text-indigo-500" />
                One-Click Coordinator Prompts ({selectedChain.case_chain_id})
              </div>
              <div className="space-y-1.5">
                {quickPrompts.map((qp) => (
                  <button
                    key={qp}
                    type="button"
                    onClick={() => handleSend(qp)}
                    className="block w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-left text-[11px] font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50/40"
                  >
                    {qp}
                  </button>
                ))}
              </div>
            </div>

            {/* Messages */}
            <div className="thin-scroll flex-1 space-y-3 overflow-y-auto p-4">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[92%] whitespace-pre-line rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                      m.role === 'user'
                        ? 'bg-slate-900 text-white'
                        : 'border border-slate-200 bg-slate-50 text-slate-800'
                    }`}
                  >
                    {m.text}
                  </div>
                  {m.briefJson && (
                    <span className="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700">
                      <MapPin className="h-3 w-3" />
                      Structured brief_json synced to map &amp; cards
                    </span>
                  )}
                </div>
              ))}
              {loading && (
                <div className="inline-flex items-center gap-2 rounded-xl border border-indigo-100 bg-indigo-50 px-3 py-2 text-xs text-indigo-700">
                  <span className="h-2 w-2 animate-ping rounded-full bg-indigo-600" />
                  Querying ReferralGraph + Maps Grounding Lite MCP (DRIVE/WALK)...
                </div>
              )}
            </div>

            {/* Input */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSend();
              }}
              className="flex items-center gap-2 border-t border-slate-200 p-3"
            >
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask ADK agent about this child, distance, or fax hub..."
                className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs focus:border-indigo-500 focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={loading || !input.trim()}
                className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-indigo-700 disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
                Send
              </button>
            </form>
          </>
        ) : (
          <div className="thin-scroll flex-1 space-y-4 overflow-y-auto p-4 text-xs">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
              <h4 className="font-bold text-slate-900">1. Connect Live ADK Cloud Run Endpoint</h4>
              <p className="mt-1 text-[11px] text-slate-600">
                Start your agent with <span className="font-mono">adk api_server agent/ --allow_origins=&quot;*&quot;</span>{' '}
                and paste the base URL below. Leave blank for instant Local Preview mode.
              </p>

              <div className="mt-3 space-y-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700">ADK Base URL</label>
                  <input
                    type="url"
                    value={draftUrl}
                    onChange={(e) => setDraftUrl(e.target.value)}
                    placeholder="https://your-adk-service-xxxxx-uc.a.run.app"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700">ADK App Name</label>
                  <input
                    type="text"
                    value={draftApp}
                    onChange={(e) => setDraftApp(e.target.value)}
                    placeholder="agent"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onSaveConfig(draftUrl, draftApp || 'agent');
                    setSessionId(null);
                    setTab('chat');
                  }}
                  className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700"
                >
                  Save Connection &amp; Return to Chat
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5">
              <div className="flex items-center justify-between">
                <h4 className="inline-flex items-center gap-1.5 font-bold text-indigo-950">
                  <Code2 className="h-4 w-4 text-indigo-600" />
                  2. Maps Grounding Lite / Maps Experience Agent Tools Snippet
                </h4>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(MAPS_MCP_SNIPPET);
                      setCopiedSnippet(true);
                      setTimeout(() => setCopiedSnippet(false), 1800);
                    } catch {
                      // ignore
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-white px-2 py-1 text-[10px] font-bold text-indigo-700"
                >
                  {copiedSnippet ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  {copiedSnippet ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="mt-2 overflow-x-auto rounded-lg bg-slate-900 p-3 font-mono text-[10px] leading-relaxed text-indigo-100">
                {MAPS_MCP_SNIPPET}
              </pre>
              <p className="mt-2 text-[11px] text-slate-600">
                <strong>Rigor Note:</strong> Maps Grounding Lite / Maps Experience agent tools (
                <span className="font-mono">compute_routes</span>) supplies <strong>DRIVE</strong> and{' '}
                <strong>WALK</strong> only (requires a Google Cloud project with Maps Grounding Lite API enabled + API
                key or OAuth; it does <strong>not</strong> return public-transit times). Transit stays a local{' '}
                <span className="font-mono">Estimate (not from Maps MCP)</span>.
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
