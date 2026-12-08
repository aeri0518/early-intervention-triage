import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  AlertTriangle,
  Bus,
  Car,
  Footprints,
  Layers,
  MapPin,
  Navigation,
  Sparkles,
  Video,
} from 'lucide-react';
import type { CandidatePathwayOption, ProviderNode, ReferralChain } from '../types';
import { cleanOrgName } from '../lib/routingEngine';

interface CaseMapProps {
  chain: ReferralChain;
  selectedOption: CandidatePathwayOption | null;
  allProviders: ProviderNode[];
  onAskMapsMcp?: () => void;
}

function makeCircleDivIcon(label: string, bg: string, border: string, size = 28) {
  return L.divIcon({
    className: 'custom-map-pin',
    html: `<div style="
      width:${size}px;height:${size}px;border-radius:9999px;
      background:${bg};border:2.5px solid ${border};color:#fff;
      font-weight:800;font-size:11px;display:flex;align-items:center;justify-content:center;
      box-shadow:0 4px 10px rgba(15,23,42,0.28);font-family:Inter,sans-serif;
    ">${label}</div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

export const CaseMap: React.FC<CaseMapProps> = ({
  chain,
  selectedOption,
  allProviders,
  onAskMapsMcp,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  const [showBreached, setShowBreached] = useState(true);
  const [showRecommended, setShowRecommended] = useState(true);
  const [showAllNodes, setShowAllNodes] = useState(false);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [chain.tract_lat || 42.5, chain.tract_lon || -75.5],
      zoom: 8,
      zoomControl: true,
      scrollWheelZoom: false,
    });

    layerGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    let cancelled = false;
    const controller = new AbortController();

    const addFallbackTiles = () => {
      if (cancelled) return;
      // US-government public-domain basemap fallback when Cloud Run Google Map Tiles proxy is unavailable
      L.tileLayer('https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}', {
        attribution: 'Map: USGS The National Map',
        maxNativeZoom: 16,
        maxZoom: 18,
      }).addTo(map);
    };

    fetch('/api/maptiles/status', { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) {
          throw new Error('Map tiles proxy unavailable');
        }
        const data = (await res.json()) as { ok?: boolean };
        if (!data.ok) throw new Error('Map tiles proxy not ready');
        if (cancelled) return;
        L.tileLayer('/api/maptiles/{z}/{x}/{y}', {
          attribution: 'Map data &copy; Google',
          maxNativeZoom: 20,
          maxZoom: 20,
        }).addTo(map);
      })
      .catch(() => addFallbackTiles());

    return () => {
      cancelled = true;
      controller.abort();
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  // Re-render routes and pins whenever case, selected option, or layer toggles change
  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
    const boundsPoints: L.LatLngExpression[] = [];

    // 1. Optional background eligible providers
    if (showAllNodes) {
      for (const p of allProviders) {
        if (!p.latitude || !p.longitude) continue;
        L.circleMarker([p.latitude, p.longitude], {
          radius: 4.5,
          fillColor: p.bilingual_services_listed && p.accepts_medicaid ? '#6366f1' : '#94a3b8',
          color: '#ffffff',
          weight: 1.5,
          fillOpacity: 0.75,
        })
          .bindPopup(
            `<div style="font-size:12px;line-height:1.4">
              <div style="font-weight:700;color:#0f172a">${cleanOrgName(p.name)}</div>
              <div style="color:#b45309;font-size:10px;font-weight:700">[Synthetic] · ${p.provider_id}</div>
              <div style="margin-top:4px;color:#334155">${p.node_role.replace(/_/g, ' ')}</div>
              <div style="margin-top:2px">Internal wait: <b>${p.median_internal_wait_days}d</b> · Waitlist: <b>${p.active_waitlist_count}</b></div>
              <div>Medicaid: <b>${p.accepts_medicaid ? 'Yes' : 'No'}</b> · Bilingual: <b>${p.bilingual_services_listed ? 'Yes' : 'No'}</b></div>
            </div>`
          )
          .addTo(group);
      }
    }

    // 2. Child Home Tract Marker
    if (chain.tract_lat && chain.tract_lon) {
      const homePt: L.LatLngExpression = [chain.tract_lat, chain.tract_lon];
      boundsPoints.push(homePt);

      L.circle(homePt, {
        radius: chain.county_name.toLowerCase().includes('bronx') ? 900 : 4500,
        color: '#4f46e5',
        fillColor: '#6366f1',
        fillOpacity: 0.12,
        weight: 1.5,
        dashArray: '4 4',
      }).addTo(group);

      L.marker(homePt, {
        icon: makeCircleDivIcon('HOME', '#4f46e5', '#ffffff', 34),
        zIndexOffset: 1000,
      })
        .bindPopup(
          `<div style="font-size:12px;line-height:1.4">
            <div style="font-weight:700;color:#1e1b4b">Child Home Tract (${chain.case_chain_id})</div>
            <div style="font-family:monospace;font-size:11px;color:#475569">GEOID: ${chain.child_home_tract_geoid}</div>
            <div style="margin-top:4px">${chain.county_name} · Age: <b>${chain.child_age_months}m</b></div>
            <div>Tract Poverty: <b>${chain.tract_poverty_pct}%</b> · Zero-Vehicle: <b>${chain.tract_no_vehicle_pct}%</b></div>
          </div>`
        )
        .addTo(group);
    }

    // 3. Breached Historical Path (Dashed Rose)
    if (showBreached && chain.hops.length > 0) {
      const breachPts: L.LatLngExpression[] = [];
      if (chain.tract_lat && chain.tract_lon) breachPts.push([chain.tract_lat, chain.tract_lon]);

      chain.hops.forEach((hop, idx) => {
        if (idx === 0) {
          breachPts.push([hop.source_lat, hop.source_lon]);
        }
        breachPts.push([hop.target_lat, hop.target_lon]);
      });

      breachPts.forEach((p) => boundsPoints.push(p));

      L.polyline(breachPts, {
        color: '#e11d48',
        weight: 3,
        opacity: 0.72,
        dashArray: '7 7',
      })
        .bindPopup(
          `<div style="font-size:12px">
            <b style="color:#be123c">Current Multi-Hop Chain (${chain.total_wait_days}d)</b><br/>
            ${chain.total_hops} hops · ${chain.fax_hops} paper-fax leg(s)
          </div>`
        )
        .addTo(group);

      // Mark breached nodes subtly
      chain.hops.forEach((hop) => {
        L.circleMarker([hop.target_lat, hop.target_lon], {
          radius: 6,
          fillColor: '#f43f5e',
          color: '#ffffff',
          weight: 2,
          fillOpacity: 0.9,
        })
          .bindPopup(
            `<div style="font-size:12px;line-height:1.4">
              <div style="font-weight:700;color:#be123c">Current Hop ${hop.hop_sequence}: ${cleanOrgName(hop.target_name)}</div>
              <div style="font-size:10px;color:#b45309;font-weight:700">[Synthetic] · ${hop.target_id}</div>
              <div>Channel: <b>${hop.transmission_channel}</b> · Wait: <b>+${hop.handoff_wait_days}d</b> (Cum: ${hop.cumulative_wait_days}d)</div>
              <div style="color:#475569">${hop.handoff_reason}</div>
            </div>`
          )
          .addTo(group);
      });
    }

    // 4. Recommended <=45d Provider Pathway (Observed hops solid, Assumed hops dashed)
    if (showRecommended && selectedOption) {
      const recNodes: { label: string; node: ProviderNode; roleShort: string; waitLabel: string }[] = [
        {
          label: '1',
          node: selectedOption.clinic,
          roleShort: 'Screening Clinic',
          waitLabel: `Origin Referral · Clinic ${selectedOption.clinicKm} km${
            selectedOption.clinicKm > 50 ? ' · far for a zero-vehicle family' : ''
          }`,
        },
        {
          label: '2',
          node: selectedOption.coordinator,
          roleShort: 'Intake Coordinator',
          waitLabel: `Hop 1: +${selectedOption.steps[0].waitDays}d · ehr_electronic_portal (${
            selectedOption.steps[0].edgeStatus
          }) · Clinic ${selectedOption.clinicKm} km / Coord ${selectedOption.coordKm} km${
            selectedOption.steps[0].farForZeroVehicle ? ' · far for a zero-vehicle family' : ''
          }`,
        },
        {
          label: '3',
          node: selectedOption.evalHub,
          roleShort: 'Evaluation Hub',
          waitLabel: `Hop 2: +${selectedOption.steps[1].waitDays}d · ehr_electronic_portal (${
            selectedOption.steps[1].edgeStatus
          }) · Eval Hub ${selectedOption.evalHubKm} km (~${selectedOption.evalTravel.driveMinutes}m drive)${
            selectedOption.steps[1].farForZeroVehicle ? ' · far for a zero-vehicle family' : ''
          }`,
        },
        {
          label: '4',
          node: selectedOption.therapyVendor,
          roleShort: 'Therapy Vendor',
          waitLabel: `Hop 3: +${selectedOption.steps[2].waitDays}d · ehr_electronic_portal (${
            selectedOption.steps[2].edgeStatus
          }) · Vendor ${selectedOption.vendorKm} km${
            selectedOption.steps[2].farForZeroVehicle ? ' · far for a zero-vehicle family' : ''
          } · Total ${selectedOption.totalExpectedDays}d`,
        },
      ];

      if (chain.tract_lat && chain.tract_lon) {
        const homePt: L.LatLngExpression = [chain.tract_lat, chain.tract_lon];
        const clinicPt: L.LatLngExpression = [selectedOption.clinic.latitude, selectedOption.clinic.longitude];
        L.polyline([homePt, clinicPt], {
          color: '#6366f1',
          weight: 2,
          opacity: 0.65,
          dashArray: '3 5',
        })
          .bindPopup(
            `<div style="font-size:12px"><b>Home → Origin Clinic</b><br/>Clinic ${selectedOption.clinicKm} km${
              selectedOption.clinicKm > 50 ? ' · <b style="color:#be123c">far for a zero-vehicle family</b>' : ''
            }</div>`
          )
          .addTo(group);
      }

      recNodes.forEach(({ node }) => {
        boundsPoints.push([node.latitude, node.longitude]);
      });

      // Draw each hop individually so assumed hops are dashed with the word "assumed"
      selectedOption.steps.forEach((step) => {
        const segPts: L.LatLngExpression[] = [
          [step.from.latitude, step.from.longitude],
          [step.to.latitude, step.to.longitude],
        ];
        const isAssumed = step.edgeStatus === 'assumed';
        const hopKmLabel =
          step.hop === 1
            ? `Clinic ${selectedOption.clinicKm} km · Coord ${selectedOption.coordKm} km`
            : step.hop === 2
              ? `Eval Hub ${selectedOption.evalHubKm} km`
              : `Vendor ${selectedOption.vendorKm} km`;

        L.polyline(segPts, {
          color: isAssumed ? '#f59e0b' : '#10b981',
          weight: 7,
          opacity: 0.2,
        }).addTo(group);

        L.polyline(segPts, {
          color: isAssumed ? '#d97706' : '#059669',
          weight: 3.5,
          opacity: 0.95,
          dashArray: isAssumed ? '8 6' : undefined,
        })
          .bindTooltip(
            `Hop ${step.hop}: e-portal (${step.edgeStatus}) · +${step.waitDays}d · ${hopKmLabel}${
              step.farForZeroVehicle ? ' · far for a zero-vehicle family' : ''
            }`,
            { sticky: true, direction: 'top' }
          )
          .bindPopup(
            `<div style="font-size:12px;line-height:1.4">
              <div style="font-weight:700;color:${isAssumed ? '#b45309' : '#065f46'}">Hop ${
                step.hop
              }: ehr_electronic_portal (${step.edgeStatus})</div>
              <div>${cleanOrgName(step.from.name)} → ${cleanOrgName(step.to.name)}</div>
              <div>Modelled wait: <b>+${step.waitDays}d</b> · ${hopKmLabel}</div>
              ${
                step.farForZeroVehicle
                  ? '<div style="color:#be123c;font-weight:700;margin-top:2px">far for a zero-vehicle family</div>'
                  : ''
              }
            </div>`
          )
          .addTo(group);
      });

      // Home -> Eval Hub direct travel indicator
      if (chain.tract_lat && chain.tract_lon) {
        L.polyline(
          [
            [chain.tract_lat, chain.tract_lon],
            [selectedOption.evalHub.latitude, selectedOption.evalHub.longitude],
          ],
          {
            color: '#0d9488',
            weight: 2,
            opacity: 0.55,
            dashArray: '2 6',
          }
        ).addTo(group);
      }

      recNodes.forEach(({ label, node, roleShort, waitLabel }) => {
        L.marker([node.latitude, node.longitude], {
          icon: makeCircleDivIcon(label, label === '3' ? '#059669' : '#0f766e', '#ffffff', 28),
          zIndexOffset: 500 + Number(label) * 10,
        })
          .bindPopup(
            `<div style="font-size:12px;line-height:1.45">
              <div style="font-weight:700;color:#065f46">Step ${label} · ${roleShort}</div>
              <div style="font-weight:700;color:#0f172a;margin-top:2px">${cleanOrgName(node.name)}</div>
              <div style="font-size:10px;color:#b45309;font-weight:700">[Synthetic] · ${node.provider_id} · ${node.city}, NY</div>
              <div style="margin-top:4px;color:#047857;font-weight:600">${waitLabel}</div>
              <div style="margin-top:3px">Medicaid: <b>${node.accepts_medicaid ? 'Listed' : 'No'}</b> · Bilingual: <b>${node.bilingual_services_listed ? 'Listed' : 'No'}</b></div>
            </div>`
          )
          .addTo(group);
      });
    }

    if (boundsPoints.length >= 2) {
      const bounds = L.latLngBounds(boundsPoints);
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 13 });
    } else if (boundsPoints.length === 1) {
      map.setView(boundsPoints[0], 11);
    }
  }, [chain, selectedOption, allProviders, showBreached, showRecommended, showAllNodes]);

  return (
    <div className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      {/* Map Header & Layer Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
            <MapPin className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-xs font-bold text-slate-900">
              Interactive Case Map · Home Tract to Matched Doctors
            </h3>
            <p className="text-[11px] text-slate-500">
              Tract <span className="font-mono">{chain.child_home_tract_geoid}</span> ({chain.county_name}) ·
              Click any pin for [Synthetic] details
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <button
            type="button"
            onClick={() => setShowRecommended((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold transition ${
              showRecommended
                ? 'bg-emerald-600 text-white'
                : 'border border-slate-200 bg-white text-slate-600'
            }`}
          >
            <span className="h-2 w-2 rounded-full bg-emerald-200" />
            Best ≤45d Route
          </button>
          <button
            type="button"
            onClick={() => setShowBreached((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold transition ${
              showBreached
                ? 'bg-rose-600 text-white'
                : 'border border-slate-200 bg-white text-slate-600'
            }`}
          >
            <span className="h-2 w-2 rounded-full bg-rose-200" />
            Breached Fax Route
          </button>
          <button
            type="button"
            onClick={() => setShowAllNodes((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold transition ${
              showAllNodes
                ? 'bg-indigo-600 text-white'
                : 'border border-slate-200 bg-white text-slate-600'
            }`}
          >
            <Layers className="h-3 w-3" />
            All {allProviders.length} Nodes
          </button>
        </div>
      </div>

      {/* Leaflet Map Canvas */}
      <div className="relative h-[320px] w-full">
        <div ref={containerRef} className="h-full w-full" />

        {/* Compact Map Legend Overlay */}
        <div className="pointer-events-none absolute right-3 top-3 z-[400] rounded-xl border border-slate-200/90 bg-white/95 px-3 py-2 text-[10px] shadow-sm backdrop-blur">
          <div className="font-bold uppercase tracking-wider text-slate-500">Map Legend</div>
          <div className="mt-1 space-y-1 text-slate-700">
            <div className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-indigo-600" />
              <span>Child Home Tract</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="h-0.5 w-4 bg-emerald-600" />
              <span>Observed e-portal hop</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="h-0.5 w-4 border-t-2 border-dashed border-amber-600" />
              <span>Assumed hop (assumed)</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="h-0.5 w-4 border-t-2 border-dashed border-rose-500" />
              <span>Current Breached Path</span>
            </div>
          </div>
        </div>
      </div>

      {/* Multi-Modal Google Maps MCP + Public Transit Travel Strip */}
      {selectedOption && (
        <div className="border-t border-slate-200 bg-slate-50/90 px-4 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <span className="inline-flex items-center gap-1 rounded-md bg-indigo-100 px-2 py-0.5 text-[11px] font-bold text-indigo-800">
                <Navigation className="h-3 w-3" />
                {selectedOption.evalTravel.driveSource === 'google_maps_mcp' &&
                selectedOption.evalTravel.walkSource === 'google_maps_mcp'
                  ? 'Maps MCP Verified (DRIVE/WALK)'
                  : selectedOption.evalTravel.driveSource === 'google_maps_mcp'
                    ? 'Maps MCP Verified (DRIVE only)'
                    : selectedOption.evalTravel.walkSource === 'google_maps_mcp'
                      ? 'Maps MCP Verified (WALK only)'
                      : 'Estimate (not from Maps MCP)'}
              </span>

              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-900">
                {selectedOption.evalTravel.recommendedMode === 'public_transit' ? (
                  <Bus className="h-3.5 w-3.5" />
                ) : selectedOption.evalTravel.recommendedMode === 'tele_home_ei' ? (
                  <Video className="h-3.5 w-3.5" />
                ) : selectedOption.evalTravel.recommendedMode === 'walk' ? (
                  <Footprints className="h-3.5 w-3.5" />
                ) : (
                  <Car className="h-3.5 w-3.5" />
                )}
                Best: {selectedOption.evalTravel.recommendedModeLabel}
              </span>

              {selectedOption.evalTravel.transitAvailable && selectedOption.evalTravel.transitMinutes !== null && (
                <span
                  className="inline-flex items-center gap-1 font-semibold text-teal-800"
                  title="Local transit speed estimate — Maps Grounding Lite MCP supplies DRIVE and WALK only"
                >
                  <Bus className="h-3.5 w-3.5 text-teal-600" />
                  {selectedOption.evalTravel.transitModeLabel}: ~{selectedOption.evalTravel.transitMinutes}m{' '}
                  <span className="text-[10px] font-normal text-slate-500">(Estimate, not from Maps MCP)</span>
                </span>
              )}

              <span className="inline-flex items-center gap-1 text-slate-700">
                <Car className="h-3.5 w-3.5 text-slate-500" />
                Eval Drive: {selectedOption.evalTravel.distanceKm} km (~{selectedOption.evalTravel.driveMinutes}m)
              </span>

              <span className="font-mono text-[11px] text-slate-600">
                Clinic: {selectedOption.clinicKm} km · Vendor: {selectedOption.vendorKm} km
              </span>

              <span className="rounded bg-slate-200/70 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
                {selectedOption.steps.map((s) => `H${s.hop}:${s.edgeStatus}`).join(' · ')}
              </span>

              {selectedOption.evalTravel.walkMinutes !== null && (
                <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                  <Footprints className="h-3.5 w-3.5" />
                  Walk: {selectedOption.evalTravel.walkMinutes}m
                </span>
              )}
            </div>

            {onAskMapsMcp && (
              <button
                type="button"
                onClick={onAskMapsMcp}
                className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-indigo-700 shadow-sm transition hover:bg-indigo-50"
              >
                <Sparkles className="h-3 w-3" />
                Check DRIVE/WALK via Maps MCP Agent
              </button>
            )}
          </div>

          <div
            className={`mt-2 flex items-start gap-2 rounded-lg border px-3 py-1.5 text-[11px] ${
              selectedOption.zeroVehicleGuardrail
                ? 'border-amber-300 bg-amber-50 text-amber-950'
                : 'border-teal-200 bg-teal-50/70 text-teal-950'
            }`}
          >
            {selectedOption.zeroVehicleGuardrail ? (
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
            ) : (
              <Bus className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-600" />
            )}
            <span>
              <strong>
                {selectedOption.zeroVehicleGuardrail
                  ? 'Driving Not Recommended:'
                  : 'Access Guidance:'}
              </strong>{' '}
              {selectedOption.evalTravel.whyNotDriving}{' '}
              {selectedOption.evalTravel.whyNotDriving.includes('Medicaid non-emergency transportation') && (
                <span
                  title="Not in the dataset; coordinator must confirm with the lead agency."
                  className="inline-flex items-center rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-slate-600 cursor-help"
                >
                  Assumption
                </span>
              )}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
