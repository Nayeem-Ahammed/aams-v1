import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  Check,
  Lock,
} from 'lucide-react';

export type WindingMilestoneStatus = 'completed' | 'current' | 'upcoming' | 'error';

export interface WindingMilestone {
  id: string;
  stepNumber: number;
  label: string;
  status: WindingMilestoneStatus;
  statusLabel: string;
  completedAt?: string;
  note: string;
  meta?: string;
  actionLabel?: string;
  actionTo?: string;
}

export interface WindingStatusTrackerProps {
  milestones: WindingMilestone[];
  defaultSelectedId?: string;
  compact?: boolean;
  embedded?: boolean;
  className?: string;
}

interface Coord {
  x: number;
  y: number;
}

// Desktop 2-row serpentine layout in 1000 x 340 viewBox:
// Row 1 (left -> right): 1 -> 2 -> 3 -> 4
// Row 2 (right -> left): 5 <- 6 <- 7 <- 8 (U-turn on right from 4 to 5)
const DESKTOP_VIEWBOX = { width: 1000, height: 340 };
const DESKTOP_POINTS: Coord[] = [
  { x: 125, y: 104 }, // 1. Eligibility
  { x: 375, y: 104 }, // 2. Application
  { x: 625, y: 104 }, // 3. Documents
  { x: 875, y: 104 }, // 4. Payment
  { x: 875, y: 238 }, // 5. Confirmed
  { x: 625, y: 238 }, // 6. Admit Card
  { x: 375, y: 238 }, // 7. Seat Plan
  { x: 125, y: 238 }, // 8. Result
];

const DESKTOP_SEGMENTS: string[] = [
  // 1 -> 2 gentle S-wave
  'M 125 104 C 208 72, 292 136, 375 104',
  // 2 -> 3 gentle S-wave
  'M 375 104 C 458 72, 542 136, 625 104',
  // 3 -> 4 gentle S-wave
  'M 625 104 C 708 72, 792 136, 875 104',
  // 4 -> 5 sweeping right U-turn
  'M 875 104 C 966 104, 966 238, 875 238',
  // 5 -> 6 gentle S-wave (right -> left)
  'M 875 238 C 792 270, 708 206, 625 238',
  // 6 -> 7 gentle S-wave (right -> left)
  'M 625 238 C 542 270, 458 206, 375 238',
  // 7 -> 8 gentle S-wave (right -> left)
  'M 375 238 C 292 270, 208 206, 125 238',
];

// Mobile vertical serpentine layout in 360 x 796 viewBox:
// Alternating left (x=72) and right (x=288) down 8 rows
const MOBILE_VIEWBOX = { width: 360, height: 796 };
const MOBILE_POINTS: Coord[] = Array.from({ length: 8 }, (_, idx) => ({
  x: idx % 2 === 0 ? 72 : 288,
  y: 55 + idx * 98,
}));

const MOBILE_SEGMENTS: string[] = MOBILE_POINTS.slice(0, -1).map((from, idx) => {
  const to = MOBILE_POINTS[idx + 1];
  const midY = (from.y + to.y) / 2;
  return `M ${from.x} ${from.y} C ${from.x} ${midY}, ${to.x} ${midY}, ${to.x} ${to.y}`;
});

function pickInitialSelectedId(
  milestones: WindingMilestone[],
  preferredId?: string
): string {
  if (preferredId && milestones.some((m) => m.id === preferredId)) {
    return preferredId;
  }
  const errorNode = milestones.find((m) => m.status === 'error');
  if (errorNode) return errorNode.id;
  const currentNode = milestones.find((m) => m.status === 'current');
  if (currentNode) return currentNode.id;
  const lastCompleted = [...milestones].reverse().find((m) => m.status === 'completed');
  return lastCompleted?.id ?? milestones[0]?.id ?? '';
}

function isSegmentCompleted(
  from: WindingMilestone | undefined,
  to: WindingMilestone | undefined
): boolean {
  if (!from || !to) return false;
  return from.status === 'completed' && to.status !== 'upcoming';
}

function formatMilestoneDate(value?: string): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function getNodeVisualClasses(
  status: WindingMilestoneStatus,
  isSelected: boolean
): {
  buttonClass: string;
  titleClass: string;
  subLabelClass: string;
  ringClass: string | null;
} {
  const selectedOutline = isSelected
    ? 'ring-2 ring-offset-2 ring-cou-text-main'
    : 'hover:ring-2 hover:ring-offset-2 hover:ring-slate-300';

  switch (status) {
    case 'completed':
      return {
        buttonClass: `border-2 border-white bg-cou-green text-white shadow-sm ${selectedOutline}`,
        titleClass: 'text-cou-text-main font-semibold',
        subLabelClass: 'text-cou-green font-medium',
        ringClass: null,
      };
    case 'current':
      return {
        buttonClass: `border-2 border-white bg-cou-blue text-white shadow-md ${
          isSelected
            ? 'ring-4 ring-cou-blue/35'
            : 'ring-4 ring-cou-blue/20'
        }`,
        titleClass: 'text-cou-blue-dark font-bold',
        subLabelClass: 'text-cou-blue font-semibold',
        ringClass: 'bg-cou-blue/30',
      };
    case 'error':
      return {
        buttonClass: `border-2 border-white bg-cou-red text-white shadow-md ${
          isSelected
            ? 'ring-4 ring-cou-red/35'
            : 'ring-4 ring-cou-red/20'
        }`,
        titleClass: 'text-cou-red font-bold',
        subLabelClass: 'text-cou-red font-semibold',
        ringClass: 'bg-cou-red/25',
      };
    case 'upcoming':
    default:
      return {
        buttonClass: `border-2 border-dashed border-slate-300 bg-slate-100 text-slate-400 ${
          isSelected ? 'ring-2 ring-offset-2 ring-slate-400' : 'hover:border-slate-400'
        }`,
        titleClass: 'text-slate-400 font-medium',
        subLabelClass: 'text-slate-400 font-normal',
        ringClass: null,
      };
  }
}

export function WindingStatusTracker({
  milestones,
  defaultSelectedId,
  compact = false,
  embedded = false,
  className = '',
}: WindingStatusTrackerProps) {
  const [selectedId, setSelectedId] = useState<string>(() =>
    pickInitialSelectedId(milestones, defaultSelectedId)
  );
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  useEffect(() => {
    setSelectedId(pickInitialSelectedId(milestones, defaultSelectedId));
  }, [milestones, defaultSelectedId]);

  const selectedMilestone =
    milestones.find((m) => m.id === selectedId) ?? milestones[0] ?? null;

  const completedCount = milestones.filter((m) => m.status === 'completed').length;
  const activeMilestone =
    milestones.find((m) => m.status === 'error' || m.status === 'current') ?? null;

  return (
    <div
      className={`${
        embedded ? 'bg-white' : 'rounded-[4px] border border-cou-border bg-white'
      } ${className}`}
      data-testid="winding-status-tracker"
    >
      {/* Top Legend & Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-cou-border px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-cou-text-muted tabular-nums">
          <span className="font-semibold text-cou-text-main">
            {completedCount} of {milestones.length} Milestones Completed
          </span>
          {activeMilestone ? (
            <span>
              · Active:{' '}
              <strong
                className={
                  activeMilestone.status === 'error'
                    ? 'font-semibold text-cou-red'
                    : 'font-semibold text-cou-blue-dark'
                }
              >
                {activeMilestone.stepNumber}. {activeMilestone.label} ({activeMilestone.statusLabel})
              </strong>
            </span>
          ) : (
            <span className="font-semibold text-cou-green">
              · Admission Journey Complete
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-4 text-[11px] font-medium text-cou-text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-cou-green" aria-hidden="true" />
            Completed
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-cou-blue" aria-hidden="true" />
            Current
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-full border border-dashed border-slate-400 bg-slate-100"
              aria-hidden="true"
            />
            Locked
          </span>
        </div>
      </div>

      {/* Desktop Serpentine S-Curve Canvas */}
      <div className="hidden px-3 py-4 md:block sm:px-5">
        <div
          className="relative mx-auto w-full max-w-[1000px] aspect-[1000/340]"
          role="region"
          aria-label="Interactive admission milestone progress path"
        >
          <svg
            viewBox={`0 0 ${DESKTOP_VIEWBOX.width} ${DESKTOP_VIEWBOX.height}`}
            className="h-full w-full overflow-visible"
            aria-hidden="true"
          >
            {/* Winding road underlay */}
            {DESKTOP_SEGMENTS.map((d, idx) => (
              <g key={`desktop-road-${idx}`}>
                <path
                  d={d}
                  fill="none"
                  stroke="#E2E8F0"
                  strokeWidth={14}
                  strokeLinecap="round"
                />
                <path
                  d={d}
                  fill="none"
                  stroke="#F8FAFC"
                  strokeWidth={8}
                  strokeLinecap="round"
                />
              </g>
            ))}

            {/* Dynamic completed / upcoming progress overlay */}
            {DESKTOP_SEGMENTS.map((d, idx) => {
              const reached = isSegmentCompleted(milestones[idx], milestones[idx + 1]);
              return (
                <path
                  key={`desktop-progress-${idx}`}
                  d={d}
                  fill="none"
                  stroke={reached ? '#198754' : '#94A3B8'}
                  strokeWidth={reached ? 5 : 3}
                  strokeLinecap="round"
                  strokeDasharray={reached ? undefined : '7 8'}
                  className="transition-colors duration-300"
                />
              );
            })}
          </svg>

          {/* Interactive Milestone Nodes */}
          {milestones.slice(0, 8).map((milestone, idx) => {
            const coord = DESKTOP_POINTS[idx];
            if (!coord) return null;
            const leftPct = (coord.x / DESKTOP_VIEWBOX.width) * 100;
            const topPct = (coord.y / DESKTOP_VIEWBOX.height) * 100;
            const isTopRow = idx < 4;
            const isSelected = selectedMilestone?.id === milestone.id;
            const isHovered = hoveredId === milestone.id;
            const visuals = getNodeVisualClasses(milestone.status, isSelected);
            const formattedDate = formatMilestoneDate(milestone.completedAt);

            // Keep hover tooltip horizontally centered unless near edges (col 0 or col 3)
            const colPos = isTopRow ? idx : 7 - idx;
            const tooltipAlignClass =
              colPos === 0
                ? 'left-0'
                : colPos === 3
                  ? 'right-0'
                  : 'left-1/2 -translate-x-1/2';

            return (
              <div
                key={milestone.id}
                style={{ left: `${leftPct}%`, top: `${topPct}%` }}
                className="absolute -translate-x-1/2 -translate-y-1/2 z-10"
              >
                <div className="relative flex items-center justify-center">
                  {/* Animated glowing halo strictly for Current / Error milestone */}
                  {visuals.ringClass && (
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none absolute -inset-2 rounded-full animate-ping motion-reduce:animate-none ${visuals.ringClass}`}
                    />
                  )}

                  <button
                    type="button"
                    onClick={() => setSelectedId(milestone.id)}
                    onMouseEnter={() => setHoveredId(milestone.id)}
                    onMouseLeave={() => setHoveredId((prev) => (prev === milestone.id ? null : prev))}
                    onFocus={() => setHoveredId(milestone.id)}
                    onBlur={() => setHoveredId((prev) => (prev === milestone.id ? null : prev))}
                    aria-current={milestone.status === 'current' ? 'step' : undefined}
                    aria-pressed={isSelected}
                    aria-label={`Step ${milestone.stepNumber}: ${milestone.label} — ${milestone.statusLabel}`}
                    className={`relative z-10 flex h-11 w-11 items-center justify-center rounded-full transition-transform duration-150 focus-visible:outline-none cursor-pointer ${
                      isSelected ? 'scale-105' : 'hover:scale-105'
                    } ${visuals.buttonClass}`}
                  >
                    {milestone.status === 'completed' ? (
                      <Check className="h-5 w-5" strokeWidth={2.75} aria-hidden="true" />
                    ) : milestone.status === 'error' ? (
                      <AlertTriangle className="h-4 w-4" strokeWidth={2.5} aria-hidden="true" />
                    ) : milestone.status === 'upcoming' ? (
                      <Lock className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <span className="text-sm font-bold tabular-nums">
                        {milestone.stepNumber}
                      </span>
                    )}
                  </button>

                  {/* Node Label (above on top row, below on bottom row) */}
                  <div
                    className={`pointer-events-none absolute left-1/2 -translate-x-1/2 w-32 text-center ${
                      isTopRow ? 'bottom-full mb-2.5' : 'top-full mt-2.5'
                    }`}
                  >
                    <p className={`text-xs leading-tight ${visuals.titleClass}`}>
                      <span className="tabular-nums mr-1 text-[11px] opacity-75">
                        {String(milestone.stepNumber).padStart(2, '0')}
                      </span>
                      {milestone.label}
                    </p>
                    <p className={`mt-0.5 text-[11px] leading-tight tabular-nums ${visuals.subLabelClass}`}>
                      {milestone.status === 'completed' && formattedDate
                        ? formattedDate
                        : milestone.statusLabel}
                    </p>
                  </div>

                  {/* Floating Hover / Focus Preview Tooltip */}
                  {isHovered && (
                    <div
                      role="tooltip"
                      className={`pointer-events-none absolute z-30 w-60 rounded-[4px] border border-cou-border bg-white p-3 text-left shadow-lg ${tooltipAlignClass} ${
                        isTopRow ? 'top-full mt-3' : 'bottom-full mb-3'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] font-semibold">
                        <span className="text-cou-text-main">
                          {milestone.stepNumber}. {milestone.label}
                        </span>
                        <span className={visuals.subLabelClass}>{milestone.statusLabel}</span>
                      </div>
                      <p className="mt-1 text-xs leading-snug text-cou-text-muted">
                        {milestone.note}
                      </p>
                      {(formattedDate || milestone.meta) && (
                        <p className="mt-1.5 text-[11px] text-slate-500 tabular-nums">
                          {[formattedDate, milestone.meta].filter(Boolean).join(' · ')}
                        </p>
                      )}
                      {milestone.actionLabel && (
                        <p className="mt-1.5 text-[11px] font-semibold text-cou-blue-dark">
                          Click node for: {milestone.actionLabel} →
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Mobile Vertical Serpentine S-Curve Canvas */}
      <div className="px-3 py-5 md:hidden">
        <div
          className="relative mx-auto w-full max-w-[360px] aspect-[360/796]"
          role="region"
          aria-label="Mobile admission milestone progress path"
        >
          <svg
            viewBox={`0 0 ${MOBILE_VIEWBOX.width} ${MOBILE_VIEWBOX.height}`}
            className="h-full w-full overflow-visible"
            aria-hidden="true"
          >
            {MOBILE_SEGMENTS.map((d, idx) => (
              <g key={`mobile-road-${idx}`}>
                <path
                  d={d}
                  fill="none"
                  stroke="#E2E8F0"
                  strokeWidth={12}
                  strokeLinecap="round"
                />
                <path
                  d={d}
                  fill="none"
                  stroke="#F8FAFC"
                  strokeWidth={7}
                  strokeLinecap="round"
                />
              </g>
            ))}

            {MOBILE_SEGMENTS.map((d, idx) => {
              const reached = isSegmentCompleted(milestones[idx], milestones[idx + 1]);
              return (
                <path
                  key={`mobile-progress-${idx}`}
                  d={d}
                  fill="none"
                  stroke={reached ? '#198754' : '#94A3B8'}
                  strokeWidth={reached ? 4.5 : 3}
                  strokeLinecap="round"
                  strokeDasharray={reached ? undefined : '6 7'}
                />
              );
            })}
          </svg>

          {milestones.slice(0, 8).map((milestone, idx) => {
            const coord = MOBILE_POINTS[idx];
            if (!coord) return null;
            const leftPct = (coord.x / MOBILE_VIEWBOX.width) * 100;
            const topPct = (coord.y / MOBILE_VIEWBOX.height) * 100;
            const isLeftNode = idx % 2 === 0;
            const isSelected = selectedMilestone?.id === milestone.id;
            const visuals = getNodeVisualClasses(milestone.status, isSelected);
            const formattedDate = formatMilestoneDate(milestone.completedAt);

            return (
              <div
                key={`mobile-node-${milestone.id}`}
                style={{ left: `${leftPct}%`, top: `${topPct}%` }}
                className="absolute -translate-x-1/2 -translate-y-1/2 z-10"
              >
                <div className="relative flex items-center justify-center">
                  {visuals.ringClass && (
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none absolute -inset-2 rounded-full animate-ping motion-reduce:animate-none ${visuals.ringClass}`}
                    />
                  )}

                  <button
                    type="button"
                    onClick={() => setSelectedId(milestone.id)}
                    aria-current={milestone.status === 'current' ? 'step' : undefined}
                    aria-pressed={isSelected}
                    aria-label={`Step ${milestone.stepNumber}: ${milestone.label} — ${milestone.statusLabel}`}
                    className={`relative z-10 flex h-11 w-11 items-center justify-center rounded-full cursor-pointer ${visuals.buttonClass}`}
                  >
                    {milestone.status === 'completed' ? (
                      <Check className="h-5 w-5" strokeWidth={2.75} aria-hidden="true" />
                    ) : milestone.status === 'error' ? (
                      <AlertTriangle className="h-4 w-4" strokeWidth={2.5} aria-hidden="true" />
                    ) : milestone.status === 'upcoming' ? (
                      <Lock className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <span className="text-sm font-bold tabular-nums">
                        {milestone.stepNumber}
                      </span>
                    )}
                  </button>

                  {/* Alternating Label Block */}
                  <button
                    type="button"
                    onClick={() => setSelectedId(milestone.id)}
                    className={`absolute top-1/2 -translate-y-1/2 w-44 cursor-pointer focus-visible:outline-none ${
                      isLeftNode
                        ? 'left-full ml-3.5 text-left'
                        : 'right-full mr-3.5 text-right'
                    }`}
                  >
                    <p className={`text-xs leading-tight ${visuals.titleClass}`}>
                      <span className="tabular-nums mr-1 text-[11px] opacity-75">
                        {String(milestone.stepNumber).padStart(2, '0')}
                      </span>
                      {milestone.label}
                    </p>
                    <p className={`mt-0.5 text-[11px] leading-tight tabular-nums ${visuals.subLabelClass}`}>
                      {milestone.statusLabel}
                      {formattedDate ? ` · ${formattedDate}` : ''}
                    </p>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Selected Milestone Interactive Detail Bar */}
      {selectedMilestone && (
        <div
          className={`border-t border-cou-border bg-cou-bg-page/70 px-4 sm:px-5 ${
            compact ? 'py-3.5' : 'py-4'
          }`}
          data-testid="winding-milestone-detail"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                <span className="font-bold uppercase tracking-wide text-cou-text-muted tabular-nums">
                  Step {selectedMilestone.stepNumber} of {milestones.length}
                </span>
                <span className="text-cou-border" aria-hidden="true">
                  ·
                </span>
                <span
                  className={`font-semibold ${
                    selectedMilestone.status === 'completed'
                      ? 'text-cou-green'
                      : selectedMilestone.status === 'current'
                        ? 'text-cou-blue-dark'
                        : selectedMilestone.status === 'error'
                          ? 'text-cou-red'
                          : 'text-slate-500'
                  }`}
                >
                  {selectedMilestone.statusLabel}
                </span>
                {formatMilestoneDate(selectedMilestone.completedAt) && (
                  <>
                    <span className="text-cou-border" aria-hidden="true">
                      ·
                    </span>
                    <span className="inline-flex items-center gap-1 text-cou-text-muted tabular-nums">
                      <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                      {formatMilestoneDate(selectedMilestone.completedAt)}
                    </span>
                  </>
                )}
              </div>

              <h3 className="text-base font-bold text-cou-text-main">
                {selectedMilestone.label}
              </h3>

              <p className="text-sm text-cou-text-muted">{selectedMilestone.note}</p>

              {selectedMilestone.meta && (
                <p className="text-xs font-medium text-cou-text-main tabular-nums">
                  {selectedMilestone.meta}
                </p>
              )}
            </div>

            {selectedMilestone.actionLabel && selectedMilestone.actionTo && (
              <div className="shrink-0">
                <Link
                  to={selectedMilestone.actionTo}
                  className={`inline-flex min-h-[44px] md:min-h-[40px] items-center justify-center gap-2 rounded-[4px] px-4 py-2 text-sm font-semibold text-white whitespace-nowrap shrink-0 transition-colors ${
                    selectedMilestone.status === 'error'
                      ? 'bg-cou-red hover:bg-red-700'
                      : selectedMilestone.status === 'completed'
                        ? 'bg-cou-green hover:bg-cou-green-dark'
                        : 'bg-cou-blue hover:bg-cou-blue-dark'
                  }`}
                >
                  <span>{selectedMilestone.actionLabel}</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
