import { clamp, joints, usable } from '../pose/types.ts';
import type { Point, Pose, Trigger } from '../pose/types.ts';

export const bones: [number, number][] = [
    [11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24],
    [23, 25], [25, 27], [27, 31], [24, 26], [26, 28], [28, 32],
];

export type Project = (point: Point) => Point;
export interface EffectFrame {
    ctx: CanvasRenderingContext2D;
    event: Trigger;
    ms: number;
    life: number;
    width: number;
    height: number;
    radius: number;
    origin: Point;
    project: Project;
    reduced: boolean;
}
export type EffectLayer = (frame: EffectFrame) => void;

const duration = 1850;
const TAU = 2 * Math.PI;

function line(ctx: CanvasRenderingContext2D, a: Point, b: Point): void {
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
}

function ray(origin: Point, radius: number, angle: number, flatten = .31): Point {
    return { x: origin.x + radius * Math.cos(angle), y: origin.y + radius * Math.sin(angle) * flatten };
}

export function skeleton(ctx: CanvasRenderingContext2D, pose: Pose, project: Project, active: boolean): void {
    ctx.save();
    ctx.strokeStyle = active ? '#85f1ff' : '#9aaaba';
    ctx.fillStyle = active ? '#cdfaff' : '#9aaaba';
    ctx.globalAlpha = active ? .94 : .47;
    ctx.lineWidth = active ? 1.8 : 1.15;
    ctx.beginPath();
    for (const [a, b] of bones) {
        if (usable(pose[a]) && usable(pose[b])) line(ctx, project(pose[a]), project(pose[b]));
    }
    ctx.stroke();
    for (const point of pose) {
        if (!usable(point)) continue;
        const { x, y } = project(point);
        ctx.beginPath();
        ctx.arc(x, y, active ? 2.3 : 1.6, 0, TAU);
        ctx.fill();
    }
    ctx.restore();
}

const tint: EffectLayer = ({ ctx, width, height, life, origin, radius }) => {
    ctx.fillStyle = 'rgba(6, 16, 38, ' + (.33 * life) + ')';
    ctx.fillRect(0, 0, width, height);
    const light = ctx.createRadialGradient(origin.x, origin.y, 0, origin.x, origin.y, radius * 1.55);
    light.addColorStop(0, 'rgba(30, 167, 248, ' + (.27 * life) + ')');
    light.addColorStop(1, 'rgba(8, 10, 25, 0)');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, width, height);
};

const floorRing: EffectLayer = ({ ctx, ms, life, origin, radius, reduced }) => {
    const grow = reduced ? 1 : .22 + .78 * (1 - Math.pow(1 - clamp(ms / 310), 3));
    const r = radius * grow;
    ctx.strokeStyle = '#79e7ff';
    ctx.shadowColor = '#4ecaff';
    ctx.shadowBlur = 14;
    ctx.lineWidth = 1.6;
    ctx.globalAlpha = life;
    for (const ratio of [1, .94, .75, .39]) {
        ctx.beginPath();
        ctx.ellipse(origin.x, origin.y, r * ratio, r * ratio * .31, 0, 0, TAU);
        ctx.stroke();
    }
    ctx.shadowBlur = 5;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    for (let i = 0; i < 48; i++) {
        const a = i * TAU / 48;
        line(ctx, ray(origin, r * .94, a), ray(origin, r * (i % 4 === 0 ? .78 : .90), a));
        if (i % 4 === 0) {
            line(ctx, ray(origin, r * .75, a), ray(origin, r * .50, a + TAU / 24));
            line(ctx, ray(origin, r * .50, a + TAU / 24), ray(origin, r * .75, a + TAU / 12));
            line(ctx, ray(origin, r * .35, a), ray(origin, r * .14, a + TAU / 12));
        }
    }
    ctx.stroke();
};

const echoes: EffectLayer = ({ ctx, ms, life, event, project, radius, reduced }) => {
    if (reduced || ms < 65) return;
    const unit = radius / 7.2;
    const reach = clamp(ms / 245);
    ctx.lineCap = 'round';
    ctx.shadowColor = '#ff4266';
    ctx.shadowBlur = 22;
    for (const direction of [-1, 1]) {
        const offset = direction * radius * (.32 + .44 * reach);
        const echo: Project = (p) => {
            const point = project(p);
            return { x: point.x + offset, y: point.y - unit * .34 };
        };
        ctx.strokeStyle = '#f83d5a';
        ctx.globalAlpha = life * (.19 + .33 * reach);
        for (const [a, b] of bones) {
            if (!usable(event.pose[a]) || !usable(event.pose[b])) continue;
            ctx.beginPath();
            ctx.lineWidth = unit * (a === 11 || a === 12 || a === 23 ? .68 : .38);
            line(ctx, echo(event.pose[a]), echo(event.pose[b]));
            ctx.stroke();
        }
        const nose = event.pose[joints.nose];
        if (usable(nose)) {
            const p = echo(nose);
            ctx.beginPath();
            ctx.fillStyle = '#ff4a64';
            ctx.ellipse(p.x, p.y, unit * .42, unit * .59, 0, 0, TAU);
            ctx.fill();
        }
    }
};

const streaks: EffectLayer = ({ ctx, ms, life, event, origin, radius, project, reduced }) => {
    if (reduced) return;
    const lead = project(event.lead);
    ctx.lineWidth = 1;
    for (let i = 0; i < 38; i++) {
        const seed = Math.sin(i * 398.28 + event.id * .11) * 49385.137;
        const f = seed - Math.floor(seed);
        const phase = ((ms / 960 + f) % 1);
        const a = i * 2.39996;
        const start = ray(origin, radius * (.39 + f * .78), a);
        const y = start.y - phase * radius * (1 + f);
        ctx.strokeStyle = i % 4 === 0 ? '#ff7a92' : '#8debff';
        ctx.globalAlpha = life * (1 - phase) * (.25 + .48 * f);
        ctx.beginPath();
        line(ctx, { x: start.x, y }, { x: start.x, y: y - radius * .29 * f });
        ctx.stroke();
    }
    ctx.globalAlpha = life * (1 - clamp(ms / 550));
    ctx.strokeStyle = '#aff4ff';
    for (let i = 0; i < 10; i++) {
        ctx.beginPath();
        const angle = i * TAU / 10 + .2;
        line(ctx, ray(lead, radius * .19, angle, 1), ray(lead, radius * .36, angle, 1));
        ctx.stroke();
    }
};

export class Effects {
    private event: Trigger | null = null;
    private started = 0;
    private layers: EffectLayer[] = [tint, floorRing, echoes, streaks];

    get active(): boolean {
        return this.event !== null;
    }

    addLayer(layer: EffectLayer): void {
        this.layers.push(layer);
    }

    fire(event: Trigger, now: number): void {
        this.event = event;
        this.started = now;
    }

    clear(): void {
        this.event = null;
    }

    render(ctx: CanvasRenderingContext2D, width: number, height: number, project: Project,
        now: number, reduced: boolean): void {
        const event = this.event;
        if (!event) return;
        const ms = Math.max(0, now - this.started);
        if (ms >= duration) {
            this.clear();
            return;
        }
        const origin = project(event.feet);
        const span = Math.abs(project({ x: event.feet.x + event.span, y: event.feet.y }).x - origin.x);
        const radius = clamp(span * 1.30, height * .16, Math.min(width * .35, height * .56));
        const life = Math.pow(1 - clamp((ms - 670) / (duration - 670)), 1.12);
        for (const layer of this.layers) {
            ctx.save();
            layer({ ctx, event, ms, life, width, height, radius, origin, project, reduced });
            ctx.restore();
        }
    }
}

export function previewTrigger(): Trigger {
    const points = Array.from({ length: 33 }, () => ({ x: .5, y: .5, z: 0, visibility: 0 }));
    const shape: [number, number, number][] = [
        [0, .50, .30], [11, .45, .40], [12, .55, .40], [13, .40, .50], [14, .60, .47], [15, .42, .56],
        [16, .62, .35], [23, .46, .61], [24, .54, .61], [25, .39, .67], [26, .61, .67],
        [27, .39, .82], [28, .61, .82], [31, .37, .83], [32, .63, .83],
    ];
    shape.forEach(([index, x, y]) => { points[index] = { x, y, z: 0, visibility: 1 }; });
    return { id: 0, time: 0, side: 'right', pose: points, feet: { x: .5, y: .82 },
        lead: points[16], span: .22 };
}
