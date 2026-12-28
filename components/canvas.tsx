'use client';
import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { enabled, titles, type Draft } from './flow-data';
import { StepIcon } from './step-icon';
import { StepBody } from './steps';

type Point = { x: number; y: number };
const origin = { x: 0, y: 0 };
const initial = [
  { x: 0, y: 0 },
  { x: 310, y: 0 },
  { x: 620, y: 0 },
  { x: 620, y: 282 },
  { x: 282, y: 282 },
  { x: 0, y: 282 },
];
const indices = initial.map((_, i) => i);
type Editor = { id: string; selected: number; error?: number; edit: (i: number) => void; caption?: string };
function bounds(points: Point[]) {
  const x = Math.min(...points.map((p) => p.x)),
    y = Math.min(...points.map((p) => p.y));
  return {
    x,
    y,
    w: Math.max(...points.map((p, i) => p.x + (i === 4 ? 276 : 232))) - x,
    h: Math.max(...points.map((p) => p.y + 256)) - y,
  };
}
export function Canvas({ d, editor }: { d: Draft; editor?: Editor }) {
  const mini = !editor;
  const key = 'sanychat.layout.' + editor?.id;
  const [points, setPoints] = useState(initial);
  const [view, setView] = useState({ ...origin, z: 1 });
  const [vertical, setVertical] = useState(false);
  const frame = useRef<HTMLDivElement>(null),
    plane = useRef<HTMLDivElement>(null);
  const drag = useRef<{ i: number; start: Point; from: Point; moved: boolean } | null>(null);
  const [moving, setMoving] = useState(-1);
  const [routes, setRoutes] = useState<{ path: string; key: string }[]>([]);
  useLayoutEffect(() => {
    if (vertical && editor && editor.selected >= 0 && matchMedia('(min-width: 761px)').matches)
      plane.current?.querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
  }, [vertical, editor?.selected]);
  const [fan, setFan] = useState(false);
  const visible = indices.filter((i) => !mini || enabled(d, i));
  const sequence = visible.join('');
  function save(next: Point[]) {
    setPoints(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {}
  }
  function fit(layout: Point[]) {
    const el = frame.current!;
    if (mini) {
      const width = plane.current!.offsetWidth;
      const z = Math.min(0.92, (el.clientWidth - 36) / width);
      setView({ x: (el.clientWidth - width * z) / 2, y: (el.clientHeight - 268 * z) / 2, z });
      return;
    }
    const b = bounds(layout);
    const z = Math.max(0.04, Math.min(1.12, (el.clientWidth - 60) / b.w, (el.clientHeight - 104) / b.h));
    setView({
      x: (el.clientWidth - b.w * z) / 2 - b.x * z,
      y: (el.clientHeight - 44 - b.h * z) / 2 - b.y * z,
      z,
    });
  }
  useLayoutEffect(() => {
    if (!mini) {
      try {
        const p = JSON.parse(localStorage.getItem(key) || 'null');
        if (
          Array.isArray(p) &&
          p.length === 6 &&
          p.every((v) => Number.isFinite(v.x) && Number.isFinite(v.y))
        )
          setPoints(p);
      } catch {}
    }
  }, [key, mini]);
  const latest = useRef(points);
  useLayoutEffect(() => {
    latest.current = points;
  }, [points]);
  useLayoutEffect(() => {
    const el = frame.current!;
    function resize() {
      const phone = matchMedia(mini ? '(max-width: 760px)' : '(max-width: 1100px)').matches;
      setVertical(phone);
      if (!phone && el.clientWidth) fit(latest.current);
    }
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    window.addEventListener('resize', resize);
    resize();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', resize);
    };
  }, [sequence, mini, vertical]);
  useLayoutEffect(() => {
    const root = plane.current!;
    function measure() {
      const box = root.getBoundingClientRect(),
        z = vertical ? box.width / root.offsetWidth : view.z;
      function center(el: Element) {
        const r = el.getBoundingClientRect();
        return { x: (r.left + r.width / 2 - box.left) / z, y: (r.top + r.height / 2 - box.top) / z };
      }
      const nodes = Array.from(root.querySelectorAll('.node'));
      const paths = nodes.slice(1).flatMap((node, j) => {
        const end = center(node.querySelector('.in')!);
        if (vertical) {
          const startY = (nodes[j].getBoundingClientRect().bottom - box.top) / z;
          return [{ path: `M${end.x} ${startY} V${end.y}`, key: String(j) }];
        }
        return Array.from(nodes[j].querySelectorAll('.out')).map((port, k) => {
          // Stacked on a phone, the line drops straight from the bottom of the card.
          const start =
            !mini && j === 2
              ? { x: center(nodes[j]).x, y: (nodes[j].getBoundingClientRect().bottom - box.top) / z }
              : center(port);
          const down = !mini && j === 2;
          const bend = Math.max(36, Math.abs(end.x - start.x) * 0.48) * (mini || j < 3 ? 1 : -1);
          const path = down
            ? `M${start.x} ${start.y} C${start.x} ${start.y + 44}, ${end.x} ${end.y - 44}, ${end.x} ${end.y}`
            : `M${start.x} ${start.y} C${start.x + bend} ${start.y}, ${end.x - bend} ${end.y}, ${end.x} ${end.y}`;
          return { path, key: [j, k, enabled(d, visible[j]), enabled(d, visible[j + 1])].join('-') };
        });
      });
      setRoutes(paths);
    }
    measure();
    const observer = new ResizeObserver(measure);
    root.querySelectorAll('.node').forEach((n) => observer.observe(n));
    return () => observer.disconnect();
  }, [points, vertical, view.z, d, fan, moving, editor?.caption, mini]);
  function zoom(factor: number) {
    const el = frame.current!;
    setView((v) => {
      const z = Math.min(2, Math.max(0.1, v.z * factor));
      return {
        z,
        x: v.x + (el.clientWidth / 2 - v.x) * (1 - z / v.z),
        y: v.y + (el.clientHeight / 2 - v.y) * (1 - z / v.z),
      };
    });
  }
  function start(e: PointerEvent<HTMLDivElement>) {
    suppress.current = false;
    if (mini || vertical || e.button !== 0 || !e.isPrimary) return;
    const card = (e.target as Element).closest<HTMLElement>('.node');
    const i = card ? Number(card.dataset.index) : -1;
    drag.current = { i, start: { x: e.clientX, y: e.clientY }, from: points[i] ?? view, moved: false };
    (card ?? e.currentTarget).setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent) {
    const a = drag.current;
    if (!a || !e.isPrimary) return;
    const x = e.clientX - a.start.x,
      y = e.clientY - a.start.y;
    if (!a.moved && Math.hypot(x, y) < 4) return;
    a.moved = true;
    setMoving(a.i);
    if (a.i === -1) setView({ ...view, x: a.from.x + x, y: a.from.y + y });
    else
      setPoints(
        points.map((p, i) => (i === a.i ? { x: a.from.x + x / view.z, y: a.from.y + y / view.z } : p)),
      );
  }
  const suppress = useRef(false);
  function end() {
    const a = drag.current;
    suppress.current = !!a?.moved;
    if (a?.moved && a.i >= 0) save(points);
    drag.current = null;
    setMoving(-1);
  }
  return (
    <div className={mini ? 'mini dots' : 'board dots'}>
      <div
        className="viewport"
        ref={frame}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      >
        <div
          className="plane"
          ref={plane}
          style={vertical ? undefined : { transform: `translate(${view.x}px,${view.y}px) scale(${view.z})` }}
        >
          <svg className="routes" aria-hidden>
            {routes.map((r) => (
              <path key={r.key} d={r.path} />
            ))}
          </svg>
          {visible.map((i) => {
            const on = enabled(d, i),
              selected = editor?.selected === i;
            const Tag = mini ? 'div' : 'button';
            return (
              <Tag
                type={mini ? undefined : 'button'}
                key={i}
                data-index={i}
                className={`node n${i} ${on ? '' : 'off'} ${selected ? 'selected' : ''} ${moving === i ? 'moving' : ''} ${editor?.error === i ? 'invalid' : ''} ${editor && editor.selected >= 0 && Math.abs(editor.selected - i) > 1 ? 'far' : ''}`}
                style={mini || vertical ? undefined : { left: points[i].x, top: points[i].y }}
                aria-pressed={mini ? undefined : selected}
                onFocus={(e) => {
                  if (mini || vertical || !e.currentTarget.matches(':focus-visible')) return;
                  const r = e.currentTarget.getBoundingClientRect(),
                    b = frame.current!.getBoundingClientRect();
                  if (r.x < b.x || r.right > b.right || r.top < b.top || r.bottom > b.bottom - 60)
                    setView({
                      ...view,
                      x: view.x + b.x + b.width / 2 - r.x - r.width / 2,
                      y: view.y + b.y + b.height / 2 - r.y - r.height / 2,
                    });
                }}
                onClick={(e) => {
                  if (!suppress.current || !e.detail) editor?.edit(i);
                }}
                onKeyDown={(e) => {
                  if (mini || !e.key.startsWith('Arrow')) return;
                  e.preventDefault();
                  const sign = ['ArrowRight', 'ArrowDown'].includes(e.key) ? 1 : -1;
                  if (vertical) {
                    plane.current?.querySelector<HTMLElement>(`.n${i + sign}`)?.focus();
                    return;
                  }
                  const axis = ['ArrowRight', 'ArrowLeft'].includes(e.key) ? 'x' : 'y';
                  save(
                    points.map((p, j) =>
                      i === j ? { ...p, [axis]: p[axis] + sign * (e.shiftKey ? 40 : 10) } : p,
                    ),
                  );
                }}
              >
                {on && (
                  <span className="node-title">
                    <StepIcon index={i} />
                    {titles[i]}
                    {!mini && <span className="ordinal">0{i + 1}</span>}
                  </span>
                )}
                {i !== 0 && <i className="in" />}
                <StepBody i={i} d={d} caption={editor?.caption} fanned={fan || (vertical && selected)} />
                {editor?.error === i && <b className="flag">Check this step</b>}
              </Tag>
            );
          })}
        </div>
      </div>
      {!mini && (
        <div className="tools" role="group" aria-label="Canvas controls">
          <button type="button" aria-label="Zoom out" onClick={() => zoom(0.8)}>
            −
          </button>
          <span>{Math.round(view.z * 100)}%</span>
          <button type="button" aria-label="Zoom in" onClick={() => zoom(1.25)}>
            ＋
          </button>
          <button type="button" onClick={() => fit(points)}>
            Fit
          </button>
          <button
            type="button"
            onClick={() => {
              save(initial);
              fit(initial);
            }}
          >
            Reset layout
          </button>
          {d.public_reply_enabled && d.public_reply_variants.trim().includes('\n') && (
            <button type="button" aria-pressed={fan} onClick={() => setFan(!fan)}>
              {fan ? 'Stack' : 'Fan'} replies
            </button>
          )}
        </div>
      )}
    </div>
  );
}
