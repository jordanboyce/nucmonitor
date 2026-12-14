/**
 * Domain-specific BYOK AI assistants for NucMonitor:
 * 1. NRC Event Notification Report (10 CFR 50.72 / Part 21) plain-English &
 *    engineering explainer.
 * 2. US Nuclear Fleet Morning Brief executive synthesis.
 * 3. Control Room Shift Simulator Senior Reactor Operator (SRO) debrief coach.
 *
 * Every function is strictly opt-in and runs through the user's own browser-local
 * BYOK AI provider (`src/services/byok-providers.ts`). When no AI key is
 * configured, callers degrade cleanly with no errors.
 */

import { getActiveByokAiProvider } from './byok-keys';
import { runByokAiCompletion, type ByokAiCompletionResult } from './byok-providers';
import type { NrcEventWithFacility } from './nrc-event-reports';
import type { FleetMorningBriefInput } from './nuclear-fleet-brief';

export function isByokAiAvailable(): boolean {
  return getActiveByokAiProvider() !== null;
}

export async function explainNrcEventReport(
  event: NrcEventWithFacility,
  signal?: AbortSignal,
): Promise<ByokAiCompletionResult | null> {
  if (!isByokAiAvailable()) return null;

  const cfrList = event.cfrSections.map((c) => `${c.code} (${c.description || 'NRC criterion'})`).join('; ');
  const unitLines = event.unitStatus
    .map((u) => `Unit ${u.unit}: scram=${u.scramCode ?? 'N'}, power ${u.initialPower ?? '?'}% -> ${u.currentPower ?? '?'}%`)
    .join('\n');

  const userPrompt = [
    `NRC Event Notification #${event.eventNumber}`,
    `Facility: ${event.facilityMatch?.name ?? event.facility} (${event.state ?? 'US'})`,
    `Emergency Class: ${event.emergencyClassLabel ?? event.emergencyClass}`,
    `Title: ${event.title}`,
    cfrList ? `10 CFR Criteria: ${cfrList}` : '',
    unitLines ? `Unit Status:\n${unitLines}` : '',
    `Licensee Narrative:\n${event.narrative.slice(0, 2600)}`,
  ].filter(Boolean).join('\n');

  return runByokAiCompletion({
    systemPrompt:
      'You are an experienced US nuclear regulatory & operations analyst explaining an official NRC Event Notification Report (10 CFR 50.72) to an informed reader. Be calm, factual, and strictly grounded in the provided text — never speculate beyond the report. Respond in 4 short bullet points labeled:\n• What happened:\n• Safety & radiological significance:\n• Why it was reported (10 CFR basis):\n• What to watch next:\nKeep total length under 160 words.',
    userPrompt,
    maxTokens: 340,
    temperature: 0.2,
    signal,
  });
}

export async function synthesizeFleetMorningBrief(
  input: FleetMorningBriefInput,
  signal?: AbortSignal,
): Promise<ByokAiCompletionResult | null> {
  if (!isByokAiAvailable()) return null;

  const status = input.reactorStatus?.summary;
  const reduced = (input.reactorStatus?.units ?? [])
    .filter((u) => u.power < 100)
    .slice(0, 12)
    .map((u) => `${u.unit}: ${u.power}% (${u.reason || u.change || 'reduced'})`)
    .join('; ');
  const events = (input.eventReports?.events ?? [])
    .filter((e) => !e.retracted)
    .slice(0, 8)
    .map((e) => `#${e.eventNumber} ${e.facilityMatch?.name ?? e.facility} [${e.emergencyClass}]: ${e.title}`)
    .join('\n');
  const flagged = input.siteSummaries
    .filter((s) => s.status !== 'normal')
    .slice(0, 10)
    .map((s) => `${s.facility.name} (${s.facility.state}) [${s.status}]: ${s.reasons.join('; ') || s.signals[0]?.summary || ''}`)
    .join('\n');
  const fr = (input.federalRegister?.documents ?? [])
    .slice(0, 5)
    .map((d) => `${d.type} (${d.publicationDate}): ${d.title}`)
    .join('\n');

  const userPrompt = [
    status
      ? `NRC Fleet Status (${status.reportDate}): ${status.unitsReported} units reported, ${status.atFullPower} at 100%, ${status.reducedPower} reduced, ${status.offline} offline, avg ${status.averagePower}%.`
      : 'NRC Fleet Status: unavailable.',
    reduced ? `Reduced/Offline Units: ${reduced}` : '',
    events ? `Recent NRC Event Notifications:\n${events}` : 'Recent NRC Event Notifications: none loaded.',
    flagged ? `EPZ All-Hazards Watch:\n${flagged}` : 'EPZ All-Hazards Watch: all facilities normal.',
    fr ? `Recent Federal Register NRC Filings:\n${fr}` : '',
  ].filter(Boolean).join('\n\n');

  return runByokAiCompletion({
    systemPrompt:
      'You are preparing a concise 4-sentence executive morning briefing for a US nuclear operations watch desk. Synthesize fleet availability, notable NRC event notifications, external EPZ hazards, and regulatory deadlines strictly from the provided snapshot. Calm, crisp, factual tone. No markdown headers or filler.',
    userPrompt,
    maxTokens: 260,
    temperature: 0.2,
    signal,
  });
}

export interface SimDebriefSummaryInput {
  plantName: string;
  reactorDesign: string;
  scenarioTitle: string;
  phase: 'completed' | 'failed';
  failReason?: string;
  grade: string;
  totalScore: number;
  maxPressurePsia: number;
  minSgLevelPct: number;
  maxTavgF: number;
  unplannedScramCount: number;
  nrcNotificationSummary: string;
  recentLog: string[];
}

export async function generateSimSroDebrief(
  input: SimDebriefSummaryInput,
  signal?: AbortSignal,
): Promise<ByokAiCompletionResult | null> {
  if (!isByokAiAvailable()) return null;

  const userPrompt = [
    `Facility: ${input.plantName} (${input.reactorDesign})`,
    `Scenario: ${input.scenarioTitle}`,
    `Outcome: ${input.phase.toUpperCase()} — Grade ${input.grade} (${input.totalScore}/100)${input.failReason ? ` · Failure: ${input.failReason}` : ''}`,
    `Peaks: Max RCS Pressure ${Math.round(input.maxPressurePsia)} psia, Min SG/RPV Level ${Math.round(input.minSgLevelPct)}%, Max Coolant Temp ${input.maxTavgF.toFixed(1)}°F, Unplanned SCRAMs ${input.unplannedScramCount}`,
    `NRC 10 CFR 50.72 Call: ${input.nrcNotificationSummary}`,
    `Shift Log (chronological excerpt):\n${input.recentLog.slice(0, 14).join('\n')}`,
  ].join('\n');

  return runByokAiCompletion({
    systemPrompt:
      'You are a Senior Reactor Operator (SRO) and NRC training instructor giving a realistic, encouraging post-shift debrief for an educational nuclear control room simulator. Give 3 concise bullet points: (1) What the crew did well, (2) Key thermal-hydraulic or regulatory lesson from their telemetry peaks, and (3) One concrete tip for their next shift. Under 140 words.',
    userPrompt,
    maxTokens: 280,
    temperature: 0.3,
    signal,
  });
}
