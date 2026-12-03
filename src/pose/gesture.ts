import { angle, clamp, distance, joints, midpoint, requiredJoints, usable } from './types.ts';
import type { Pose, Side, Trigger } from './types.ts';

export interface GestureOptions {
    holdMs: number;
    sensitivity: number;
}

export interface GestureStatus {
    phase: 'acquire' | 'ready' | 'hold' | 'release';
    progress: number;
    hint: string;
    checks?: PoseChecks;
    trigger?: Trigger;
}

export interface PoseChecks {
    feet: { passed: boolean; spread: number; minimum: number };
    crouch: { passed: boolean; drop: number; minimum: number };
    arms: boolean;
    score: { value: number; minimum: number } | null;
    hold: { verifiedMs: number; targetMs: number; observations: number };
}

interface Baseline { torso: number; leg: number }
interface Match { side: Side; score: number; valid: boolean }

const RELEASE_MS = 425;
const COOLDOWN_MS = 1850;
const GAP_MS = 180;
export const MIN_HOLD_OBSERVATIONS = 3;
const sides = ['left', 'right'] as const;

export class GestureRecognizer {
    private baseline: Baseline | null = null;
    private neutral: Baseline[] = [];
    private filtered: Pose | null = null;
    private trackId = 0;
    private lastFrame = 0;
    private goodFrame = 0;
    private candidate: Side | null = null;
    private held = 0;
    private observations = 0;
    private consecutive = false;
    private neutralSince: number | null = null;
    private firedAt = -Infinity;
    private releasing = false;
    private eventId = 0;

    reset(): void {
        this.baseline = null;
        this.neutral = [];
        this.filtered = null;
        this.neutralSince = null;
        this.goodFrame = 0;
        this.lastFrame = 0;
        this.clearHold();
    }

    update(pose: Pose | null, trackId: number, width: number, height: number, time: number,
        options: GestureOptions): GestureStatus {
        if (trackId !== this.trackId) {
            this.reset();
            this.trackId = trackId;
        }
        const dt = this.lastFrame ? time - this.lastFrame : 0;
        if (this.lastFrame && dt <= 0) return this.status('Waiting for a fresh frame');
        this.lastFrame = time;
        if (time - this.goodFrame > GAP_MS) {
            this.filtered = null;
            this.neutralSince = null;
            this.clearHold();
        }
        if (!pose || !requiredJoints.every((index) => usable(pose[index]))) {
            this.consecutive = false;
            this.neutralSince = null;
            this.neutral = [];
            return this.status(pose ? 'Keep both wrists and feet in frame' : 'Waiting for a clear performer');
        }
        this.goodFrame = time;
        const previous = this.filtered;
        const alpha = dt ? 1 - Math.exp(-dt / 64) : 1;
        this.filtered = previous ? pose.map((point, index) => {
            const old = previous[index];
            return { ...point, x: old.x + alpha * (point.x - old.x),
                y: old.y + alpha * (point.y - old.y), z: old.z + alpha * (point.z - old.z) };
        }) : pose;
        const pixels = this.filtered.map((point) => ({ x: point.x * width, y: point.y * height }));
        const { left, right } = joints;
        const shoulders = midpoint(pixels[left.shoulder], pixels[right.shoulder]);
        const hips = midpoint(pixels[left.hip], pixels[right.hip]);
        const feet = midpoint(pixels[left.ankle], pixels[right.ankle]);
        const torso = distance(shoulders, hips);
        if (torso < height * 0.075) {
            this.clearHold();
            this.neutralSince = null;
            this.neutral = [];
            return this.status('Move a little closer');
        }
        const leg = feet.y - hips.y;
        const knee = Math.min(...sides.map((side) => {
            const j = joints[side];
            return angle(pixels[j.hip], pixels[j.knee], pixels[j.ankle]);
        }));
        const upright = knee >= 151 && leg / torso > 0.95 && sides.every((side) =>
            pixels[joints[side].wrist].y - shoulders.y > torso * 0.47);
        if ((!this.baseline || this.releasing) && upright) {
            if (this.neutralSince === null) this.neutral = [];
            this.neutralSince ??= time;
            this.neutral.push({ torso, leg });
            if (this.neutral.length > 45) this.neutral.shift();
            if (time - this.neutralSince >= RELEASE_MS && time - this.firedAt >= COOLDOWN_MS) {
                const median = (key: keyof Baseline) => {
                    const values = this.neutral.map((sample) => sample[key]).sort((a, b) => a - b);
                    return values[Math.floor(values.length / 2)];
                };
                this.baseline = { torso: median('torso'), leg: median('leg') };
                this.releasing = false;
                this.neutral = [];
                this.neutralSince = null;
            }
        } else if (!upright) {
            this.neutralSince = null;
            this.neutral = [];
        }
        if (this.releasing) return this.status('Stand up and lower both hands to reset');
        const baseline = this.baseline;
        if (!baseline) return this.status('Stand upright with your arms relaxed');
        if (upright && (torso / baseline.torso > 1.24 || torso / baseline.torso < 0.79)) {
            this.reset();
            return this.status('Distance changed · stand still to recalibrate');
        }

        const scale = baseline.torso;
        const spread = Math.abs(pixels[left.ankle].x - pixels[right.ankle].x) / scale;
        const drop = (baseline.leg - leg) / scale;
        const loose = options.sensitivity * 0.14;
        const minSpread = 1.02 - loose;
        const minDrop = 0.31 - loose;
        const wide = spread >= minSpread && Math.min(pixels[left.ankle].x, pixels[right.ankle].x) < hips.x &&
            Math.max(pixels[left.ankle].x, pixels[right.ankle].x) > hips.x;
        const crouch = drop >= minDrop && (knee <= 164 || drop >= 0.52 - loose);
        const matches: Match[] = sides.map((side) => {
            const lead = joints[side];
            const rear = joints[side === 'left' ? 'right' : 'left'];
            const height = (shoulders.y - pixels[lead.wrist].y) / scale;
            const low = (pixels[rear.wrist].y - shoulders.y) / scale;
            const rearOffset = Math.abs(pixels[rear.wrist].x - pixels[rear.hip].x) / scale;
            const reachOffset = Math.abs(pixels[lead.wrist].x - shoulders.x) / scale;
            const reachDepth = (this.filtered![lead.shoulder].z - this.filtered![lead.wrist].z) * width / scale;
            const elbowLift = (pixels[lead.elbow].y - pixels[lead.wrist].y) / scale;
            return {
                side,
                valid: height >= -0.22 - loose && height <= 1.0 + loose && low >= 0.40 - loose &&
                    low <= 1.48 && rearOffset <= 0.91 + loose && reachOffset <= 1.27 + loose &&
                    height + low >= 0.45 - loose,
                score: 0.35 + 0.15 * clamp(spread / 1.7) + 0.15 * clamp(drop / 0.66) +
                    0.18 * clamp((height + low) / 0.90) + 0.10 * clamp((elbowLift + 0.10) / 0.48) +
                    0.07 * clamp((reachDepth + 0.16) / 0.75),
            };
        });
        const match = (this.candidate ? matches.find((item) => item.side === this.candidate) :
            matches.filter((item) => item.valid).sort((a, b) => b.score - a.score)[0]);
        const minimum = 0.79 - 0.20 * options.sensitivity - (this.candidate ? 0.10 : 0);
        const score = wide && crouch && match?.valid ? { value: match.score, minimum } : null;
        const checks: PoseChecks = {
            feet: { passed: wide, spread, minimum: minSpread },
            crouch: { passed: crouch, drop, minimum: minDrop },
            arms: match?.valid === true,
            score,
            hold: { verifiedMs: 0, targetMs: options.holdMs, observations: 0 },
        };
        if (!match || !score || score.value < score.minimum) {
            this.clearHold();
            const hint = !wide ? 'Set your feet wider apart' : !crouch ? 'Lower into a wide stance' :
                !checks.arms ? 'Reach one palm forward and keep the other near your waist' :
                    'Make the stance more distinct before holding';
            return this.status(hint, checks);
        }
        if (this.candidate && this.consecutive) this.held += dt;
        this.candidate = match.side;
        this.consecutive = true;
        this.observations++;
        checks.hold.verifiedMs = this.held;
        checks.hold.observations = this.observations;
        if (this.held < options.holdMs || this.observations < MIN_HOLD_OBSERVATIONS) {
            return this.status('Hold that pose', checks);
        }

        const trigger: Trigger = {
            id: ++this.eventId, time, side: match.side, pose: this.filtered,
            feet: midpoint(this.filtered[left.ankle], this.filtered[right.ankle]),
            lead: this.filtered[joints[match.side].wrist], span: spread * scale / width,
        };
        this.clearHold();
        this.firedAt = time;
        this.releasing = true;
        return { phase: 'release', progress: 1, hint: 'Effect triggered', checks, trigger };
    }

    private clearHold(): void {
        this.candidate = null;
        this.consecutive = false;
        this.held = 0;
        this.observations = 0;
    }

    private status(hint: string, checks?: PoseChecks): GestureStatus {
        const progress = checks ? clamp(checks.hold.verifiedMs / checks.hold.targetMs) : 0;
        return { hint, checks, progress, phase: this.releasing ? 'release' :
            this.candidate ? 'hold' : this.baseline ? 'ready' : 'acquire' };
    }
}
