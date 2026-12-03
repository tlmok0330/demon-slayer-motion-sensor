import { describe } from '../pose/tracker.ts';
import { distance, joints, usable } from '../pose/types.ts';
import type { Point, PoseFrame } from '../pose/types.ts';
import { Effects, skeleton } from './effects.ts';
import type { Project } from './effects.ts';

export function projection(width: number, height: number, sourceWidth: number, sourceHeight: number,
    mirror: boolean): Project {
    const scale = Math.min(width / sourceWidth, height / sourceHeight);
    const contentWidth = sourceWidth * scale;
    const contentHeight = sourceHeight * scale;
    return (point) => ({
        x: (width - contentWidth) / 2 + (mirror ? 1 - point.x : point.x) * contentWidth,
        y: (height - contentHeight) / 2 + point.y * contentHeight,
    });
}

export class Stage {
    readonly effects = new Effects();
    private ctx: CanvasRenderingContext2D | null = null;
    private pixelRatio = 1;
    private width = 1;
    private height = 1;
    private sourceWidth = 4;
    private sourceHeight = 3;
    private drawn = false;
    mirror = true;
    showDots = false;
    reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    constructor(private readonly video: HTMLVideoElement, private readonly canvas: HTMLCanvasElement) {
        new ResizeObserver(() => this.resize()).observe(canvas);
        this.resize();
    }

    setMirror(mirror: boolean): void {
        this.mirror = mirror;
        this.video.classList.toggle('mirrored', mirror);
    }

    pick(event: PointerEvent, frame: PoseFrame): number | null {
        const rect = this.canvas.getBoundingClientRect();
        const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
        const project = this.map();
        let best: { index: number; cost: number } | null = null;
        frame.poses.forEach((pose, index) => {
            const metric = describe(pose, frame.width, frame.height, index);
            if (!metric) return;
            const visible = pose.filter((joint) => usable(joint)).map(project);
            const center = project(metric.center);
            const xs = visible.map((joint) => joint.x);
            const ys = visible.map((joint) => joint.y);
            if (point.x < Math.min(...xs) - 18 || point.x > Math.max(...xs) + 18 ||
                point.y < Math.min(...ys) - 14 || point.y > Math.max(...ys) + 24) return;
            const cost = distance(point, center);
            if (!best || cost < best.cost) best = { index, cost };
        });
        return (best as { index: number } | null)?.index ?? null;
    }

    render(now: number, frame: PoseFrame | null, selected: number | null, live: boolean): void {
        this.sourceWidth = live ? this.video.videoWidth || 4 : this.width;
        this.sourceHeight = live ? this.video.videoHeight || 3 : this.height;
        const hasLandmarks = this.showDots && frame && frame.poses.length > 0;
        if (!this.effects.active && !hasLandmarks) {
            if (this.drawn) this.ctx?.clearRect(0, 0, this.width, this.height);
            this.drawn = false;
            return;
        }
        if (!this.ctx) {
            this.ctx = this.canvas.getContext('2d');
            if (!this.ctx) {
                this.effects.clear();
                this.showDots = false;
                return;
            }
            this.ctx.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, 0, 0);
        }
        this.drawn = true;
        const project = this.map();
        this.ctx.clearRect(0, 0, this.width, this.height);
        this.effects.render(this.ctx, this.width, this.height, project, now, this.reduced);
        if (!frame || !this.showDots) return;
        for (const [i, pose] of frame.poses.entries()) {
            skeleton(this.ctx, pose, project, i === selected);
            const shoulder = pose[joints.left.shoulder];
            if (!usable(shoulder)) continue;
            const tag = project(shoulder);
            this.ctx.font = '11px ui-monospace, monospace';
            this.ctx.fillStyle = i === selected ? '#aff6ff' : '#b6c3d6';
            this.ctx.fillText(i === selected ? 'LOCKED' : String(i + 1), tag.x + 8, tag.y - 11);
        }
    }

    private map(): Project {
        return projection(this.width, this.height, this.sourceWidth, this.sourceHeight, this.mirror);
    }

    private resize(): void {
        const rect = this.canvas.getBoundingClientRect();
        this.width = Math.max(1, rect.width);
        this.height = Math.max(1, rect.height);
        this.pixelRatio = Math.min(devicePixelRatio || 1, 2);
        this.canvas.width = Math.round(this.width * this.pixelRatio);
        this.canvas.height = Math.round(this.height * this.pixelRatio);
        this.ctx?.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, 0, 0);
    }
}
