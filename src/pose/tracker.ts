import { angle, distance, joints, midpoint, requiredJoints, usable } from './types.ts';
import type { Point, Pose, PoseFrame } from './types.ts';

interface Candidate {
    index: number;
    center: Point;
    torso: number;
    visible: number;
    standing: boolean;
}

export interface Selection {
    index: number | null;
    id: number;
    state: 'searching' | 'locked' | 'ambiguous' | 'lost';
}

export function describe(pose: Pose, width: number, height: number, index: number): Candidate | null {
    const { left, right } = joints;
    const a = pose[left.shoulder];
    const b = pose[right.shoulder];
    const c = pose[left.hip];
    const d = pose[right.hip];
    if (![a, b, c, d].every((point) => usable(point))) return null;
    const shoulders = midpoint(a, b);
    const hips = midpoint(c, d);
    const center = midpoint(shoulders, hips);
    const torso = Math.hypot((shoulders.x - hips.x) * width, (shoulders.y - hips.y) * height);
    if (torso < height * 0.055) return null;
    const visible = requiredJoints.filter((joint) => usable(pose[joint])).length / requiredJoints.length;
    const pixel = (joint: number) => ({ x: pose[joint].x * width, y: pose[joint].y * height });
    const standing = visible === 1 && [left, right].every((side) =>
        (pose[side.ankle].y - pose[side.hip].y) * height > 0.92 * torso &&
        angle(pixel(side.hip), pixel(side.knee), pixel(side.ankle)) > 145);
    return { index, center, torso, visible, standing };
}

export class PerformerTracker {
    private track: Candidate | null = null;
    private chosenAt = 0;
    private serial = 0;
    private emptySince: number | null = null;

    reset(): void {
        this.track = null;
        this.emptySince = null;
    }

    select(frame: PoseFrame, index: number): Selection {
        const pose = frame.poses[index];
        const candidate = pose && describe(pose, frame.width, frame.height, index);
        return candidate ? this.acquire(candidate, frame.time) : this.update(frame);
    }

    update(frame: PoseFrame): Selection {
        const { poses, width, height, time } = frame;
        const candidates = poses.flatMap((pose, index) => {
            const candidate = describe(pose, width, height, index);
            return candidate ? [candidate] : [];
        });
        if (!candidates.length) {
            this.emptySince ??= time;
            if (time - this.emptySince > 900) this.reset();
            return this.result(this.track ? 'lost' : 'searching');
        }
        this.emptySince = null;
        const track = this.track;
        if (!track) {
            const ranked = candidates.filter((item) => item.standing).map((item) => ({
                item,
                score: Math.log(item.torso / height) + 0.55 * item.visible -
                    0.7 * distance(item.center, { x: 0.5, y: 0.48 }),
            })).sort((a, b) => b.score - a.score);
            if (!ranked.length) return this.result('searching');
            if (ranked[1] && ranked[0].score - ranked[1].score < 0.14) return this.result('ambiguous');
            return this.acquire(ranked[0].item, time);
        }

        const age = time - this.chosenAt;
        if (age > 650) return this.result('lost');
        const matches = candidates.flatMap((item) => {
            const ratio = item.torso / track.torso;
            const travel = Math.hypot((item.center.x - track.center.x) * width,
                0.66 * (item.center.y - track.center.y) * height) / track.torso;
            const allowed = Math.min(1.1, 0.50 + age / 750);
            if (travel > allowed || ratio < 0.58 || ratio > 1.68) return [];
            return [{ item, cost: travel + 0.85 * Math.abs(Math.log(ratio)) + 0.20 * (1 - item.visible) }];
        }).sort((a, b) => a.cost - b.cost);
        if (!matches.length) return this.result('lost');
        if (matches[1] && matches[1].cost - matches[0].cost < 0.23) return this.result('ambiguous');
        const selected = matches[0].item;
        this.track = { ...selected, torso: 0.78 * track.torso + 0.22 * selected.torso };
        this.chosenAt = time;
        return { index: selected.index, id: this.serial, state: 'locked' };
    }

    private acquire(candidate: Candidate, time: number): Selection {
        this.track = candidate;
        this.chosenAt = time;
        this.serial++;
        return { index: candidate.index, id: this.serial, state: 'locked' };
    }

    private result(state: Selection['state']): Selection {
        return { index: null, id: this.serial, state };
    }
}
