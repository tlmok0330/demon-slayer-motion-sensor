export interface Point {
    x: number;
    y: number;
}

export interface Landmark extends Point {
    z: number;
    visibility: number;
}

export type Pose = readonly Landmark[];
export type Side = 'left' | 'right';

export interface PoseFrame {
    poses: readonly Pose[];
    width: number;
    height: number;
    time: number;
}

export interface Trigger {
    id: number;
    time: number;
    side: Side;
    pose: Pose;
    feet: Point;
    lead: Point;
    span: number;
}

export const joints = {
    nose: 0,
    left: { shoulder: 11, elbow: 13, wrist: 15, hip: 23, knee: 25, ankle: 27 },
    right: { shoulder: 12, elbow: 14, wrist: 16, hip: 24, knee: 26, ankle: 28 },
} as const;

export const requiredJoints = [...Object.values(joints.left), ...Object.values(joints.right)];

export function midpoint(a: Point, b: Point): Point {
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export function distance(a: Point, b: Point): number {
    return Math.hypot(a.x - b.x, a.y - b.y);
}

export function angle(a: Point, center: Point, b: Point): number {
    const dot = (a.x - center.x) * (b.x - center.x) + (a.y - center.y) * (b.y - center.y);
    const lengths = distance(a, center) * distance(b, center);
    return lengths > 0 ? Math.acos(clamp(dot / lengths, -1, 1)) * 180 / Math.PI : 0;
}

export function clamp(value: number, low = 0, high = 1): number {
    return Math.max(low, Math.min(high, value));
}

export function usable(point: Landmark | undefined, confidence = 0.42): point is Landmark {
    return !!point && Number.isFinite(point.x) && Number.isFinite(point.y) &&
        point.visibility >= confidence && point.x >= 0.005 && point.x <= 0.995 &&
        point.y >= 0.005 && point.y <= 0.995;
}
