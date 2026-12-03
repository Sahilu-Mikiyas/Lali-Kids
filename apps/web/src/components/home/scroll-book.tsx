"use client";

import Link from "next/link";
import { useMotionValueEvent, useScroll } from "motion/react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";

import type { Lang, Story } from "@/content/stories";
import { useLang, useT } from "@/i18n/provider";
import { backClip, backTransform, computeCurl, constrain, cornerPath, points, polygon } from "@/lib/page-curl";
import { CoverBack, CoverFront } from "../book/cover";
import { EndArt } from "../book/page-art";
import { BleedScene, fallbackEdges, useEdges } from "../book/bleed";
import { READER } from "../book/reader-words";
import { SkyGlow, skyFor, skyProps, type Sky } from "../book/sky";
import { nameTones } from "@/lib/story-names";
import { SceneBody } from "../scenes";

/*
  The home page's scroll book: a short demo of a free story that you read by scrolling.

  A tall track holds a sticky, full-screen stage. How far the track has scrolled drives
  everything (nothing listens to the wheel or touch, so the browser's own scrolling and
  momentum stay as they are):

    1. grow    the closed book card opens its cover and grows until it fills the screen;
    2. pages   each further stretch of scroll curls one page over (src/lib/page-curl.ts),
               and the words of the page underneath light up as it settles;
    3. close   after The End the cover swings shut, the book shrinks back, and the track
               ends, so the page simply carries on.

  Only the page on show and its neighbours are mounted; the rest of the work is transforms,
  opacity and the curl's clip paths, written straight to the DOM on each scroll frame.

  Edge to edge: the scenes are drawn for 4:3 with what matters roughly in x 50..350 and
  y 60..300 (characters sometimes stand nearer the edges, so x 30..370 is kept).
  `frame` scales the picture as large as it can without losing that box, bottom-aligned, and
  where the screen is wider or taller than the picture, the reader's `BleedScene` carries the
  scene's own sky and ground on to the edges (colours sampled from each page ahead of time,
  see book/bleed.tsx), so no bars show and the reader and this book look the same.

  With reduced motion the stage is not used at all: <StillBook> shows the same pages, drawn the
  same way (the picture to its edges, the words on its sky, the pitch card last), still, with
  previous and next buttons (the switch is in CSS, so nothing jumps).
*/

export type DemoPage = { n: number; en: string; am: string };

/** Lengths of scroll, in screen heights. */
const GROW = 1.1;
const FIRST = 0.35;
const TURN = 0.45;
const DWELL = 0.3;
const PER = TURN + DWELL;
/** The last page stays a while: it carries a word to parents (see `Pitch`). */
const END = 0.8;
const CLOSE = 1.1;

export function bookLength(pages: number) {
  const pagesAt = GROW + FIRST;
  const endAt = pagesAt + pages * PER;
  const closeAt = endAt + END;
  return { pagesAt, endAt, closeAt, total: closeAt + CLOSE };
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const ease = (t: number) => t * t * (3 - 2 * t);

/** Where the 400x300 picture goes on a W x H page (see the note at the top). */
export function frame(W: number, H: number) {
  const s = Math.min(Math.max(W / 400, H / 300), W / 340, H / 240);
  const bw = 400 * s;
  const bh = 300 * s;
  return { s, bw, bh, left: (W - bw) / 2, top: H - bh };
}

type Frame = ReturnType<typeof frame>;

/** Size of the book's words for a W x H screen (the pitch card's too). */
function wordSize(W: number, H: number, lang: Lang) {
  const px = Math.max(18, Math.min(W / 19, H / 26, 32));
  return lang === "am" ? px * 0.92 : px;
}

/** The story pages' words sit on the sky, bigger than the old card's (as in the reader). */
function skySize(W: number, H: number) {
  return Math.max(22, Math.min(W / 14.5, H / 20, 42));
}

/* ---------- the picture, carried to the screen's edges ---------- */

/** The picture where `frame` puts it on a W x H page, its sky and ground carried to the edges. */
function Picture({ f, W, H, story, page }: { f: Frame; W: number; H: number; story: Story; page: number }) {
  const kind = story.scene;
  const edges = useEdges(kind, page) ?? fallbackEdges(story.color);
  if (!kind) return null;
  return (
    <div className="absolute inset-0">
      <BleedScene w={W} h={H} fit={{ s: f.s, ox: f.left, oy: f.top }} edges={edges}>
        <SceneBody kind={kind} page={page} />
      </BleedScene>
    </div>
  );
}

/* ---------- the words ---------- */

/**
 * A page's words on its sky, as the reader sets them (book/sky.tsx): no card, a soft glow of the
 * sky's own colour behind them (fixed: only the words' brightness changes while scrolling),
 * and the characters' names in their own colours.
 */
function Words({
  text,
  en,
  cast,
  lang,
  size,
  sky,
  cardRef,
  head,
  foot,
  still = false,
}: {
  text: string;
  en: string;
  /** The demo's pages, which say who its characters are (see lib/story-names.ts). */
  cast: Pick<Story, "pages">;
  lang: Lang;
  size: number;
  sky: Sky;
  cardRef?: (el: HTMLDivElement | null) => void;
  head: ReactNode;
  foot?: ReactNode;
  /** The still book (reduced motion): every word lit, and the soft halo round each letter. */
  still?: boolean;
}) {
  const words = text.split(/\s+/).filter(Boolean);
  const tones = nameTones(cast, words, lang, en);
  const sp = skyProps(sky);
  return (
    <div
      ref={cardRef}
      data-words={words.length}
      data-sky={sky.dark ? "dark" : "light"}
      className={`home-sbook-card pointer-events-auto relative mx-auto w-full max-w-[30em] px-[0.4em] pt-[0.3em] ${sp.className} ${still ? "" : "lali-sky-flat"}`}
      style={{ ...sp.style, fontSize: size, ...(still ? { "--lit": words.length + 1 } : null) } as CSSProperties}
    >
      <SkyGlow />
      <div className="relative">
        <div className="lali-sky-head mb-[0.3em] flex items-center justify-between gap-3 text-[0.46em] font-bold">{head}</div>
        <p className={lang === "am" ? "lali-story-am leading-[1.6]" : "lali-story-en leading-[1.45]"}>
          {words.map((w, i) => (
            <span key={i} className="home-sbook-word" data-tone={tones[i]} style={{ "--i": i } as CSSProperties}>
              {w}
              {i < words.length - 1 ? " " : ""}
            </span>
          ))}
        </p>
        {foot}
      </div>
    </div>
  );
}

/* ---------- the last page: a word to busy parents ---------- */

/** The values badges, in the site's colours (gold takes dark letters). */
const BADGES = [
  ["#E8513B", "#fff"],
  ["#0E8C80", "#fff"],
  ["#F5B21E", "#2A1A00"],
  ["#D63B72", "#fff"],
  ["#2F5BD3", "#fff"],
] as const;

/** How many parts of the pitch light up one after another (see `Pitch`). */
const PITCH_PARTS = 10;

/**
 * The End, then why Lali: the hook, the values as badges, the proof, the contrast and two ways on.
 * Sized in em of the parent's font size. Each part pops in as --lit (on the parent) passes its index.
 */
function Pitch({ lang, href, start }: { lang: Lang; href: string; start: string }) {
  const t = useT();
  const p = t.home.try.pitch;
  const script = lang === "am" ? "font-ethiopic leading-[1.5]" : "font-body leading-[1.3]";
  const at = (i: number) => ({ "--i": i }) as CSSProperties;
  return (
    <>
      <p className="home-sbook-pop font-display text-[1.5em] font-black leading-[1.1] text-coral" style={at(0)}>
        {READER[lang].theEnd}
      </p>
      <p className={`home-sbook-pop mt-[0.3em] ${script} font-bold`} style={at(1)}>
        {p.hook}
      </p>
      <ul className="mt-[0.45em] flex flex-wrap gap-[0.4em] text-[max(13px,0.6em)]">
        {p.values.map((v, k) => (
          <li
            key={v}
            className={`home-sbook-pop rounded-full px-[0.8em] py-[0.2em] font-extrabold shadow-[0_3px_0_rgba(27,42,78,.18)] ${lang === "am" ? "font-ethiopic" : "font-display"}`}
            style={{ ...at(2 + k), background: BADGES[k % BADGES.length][0], color: BADGES[k % BADGES.length][1] }}
          >
            {v}
          </li>
        ))}
      </ul>
      <div className={`mt-[0.55em] space-y-[0.15em] text-[max(14px,0.66em)] font-bold ${script}`}>
        <p className="home-sbook-pop text-paper-ink/80" style={at(7)}>
          {p.proof}
        </p>
        <p className="home-sbook-pop text-teal-deep" style={at(8)}>
          {p.contrast}
        </p>
      </div>
      <div className="home-sbook-pop mt-[0.7em] flex flex-wrap items-center gap-x-[0.6em] gap-y-[0.7em] text-[max(15px,0.6em)]" style={at(9)}>
        <Link href={start} className="btn btn-primary !px-[1.1em] !py-[0.55em] !text-[1em]" data-pitch-start="">
          {p.start} →
        </Link>
        <Link href={href} className="btn btn-plain !px-[1.1em] !py-[0.55em] !text-[1em]">
          {t.home.try.readAll}
        </Link>
      </div>
    </>
  );
}

/** The last page's card: the story's name, then the pitch. It stays a card (it is not the story). */
function PitchCard({ story, lang, size, href, start, cardRef, lit = false }: { story: Story; lang: Lang; size: number; href: string; start: string; cardRef?: (el: HTMLDivElement | null) => void; lit?: boolean }) {
  return (
    <div
      ref={cardRef}
      data-words={PITCH_PARTS}
      data-sbook-pitch=""
      className="pointer-events-auto relative mx-auto w-full max-w-[54rem] rounded-[26px] bg-paper/95 px-[1.1em] pb-[0.9em] pt-[0.55em] text-paper-ink shadow-[0_14px_40px_-16px_rgba(27,42,78,.55)]"
      style={{ fontSize: size, ...(lit ? { "--lit": PITCH_PARTS } : null) } as CSSProperties}
    >
      <p className="mb-[0.2em] text-[0.45em] font-bold text-paper-ink/55">{story.title[lang]}</p>
      <Pitch lang={lang} href={href} start={start} />
    </div>
  );
}

/** The look of a page's words on its sky, worked out from the page's sky once (not on scroll frames). */
function useWordsSky(story: Story, page: number, W: number, Hs: number, f: Frame) {
  const edges = useEdges(story.scene, page);
  return useMemo(
    () => skyFor({ x: 0, y: 0, w: W, h: Math.min(Hs * 0.42, f.top + 170 * f.s) }, { s: f.s, ox: f.left, oy: f.top }, edges ?? fallbackEdges(story.color)),
    [W, Hs, f, edges, story.color],
  );
}

/**
 * How far the last page's card sits above the bottom: on narrower screens it spans the corners,
 * so it clears the Skip button (bottom left) and the music button (bottom right).
 */
const endLift = (W: number) => (W < 1200 ? 88 : 16);

/* ---------- one page ---------- */

type FaceProps = {
  i: number;
  n: number;
  story: Story;
  page: DemoPage | null;
  lang: Lang;
  W: number;
  H: number;
  Hs: number;
  href: string;
  start: string;
  cast: Pick<Story, "pages">;
  faceRef: (i: number, el: HTMLDivElement | null) => void;
  cardRef: (i: number, el: HTMLDivElement | null) => void;
};

const Face = memo(function Face({ i, n, story, page, lang, W, H, Hs, href, start, cast, faceRef, cardRef }: FaceProps) {
  const t = useT();
  const f = useMemo(() => frame(W, Hs), [W, Hs]);
  const size = wordSize(W, Hs, lang);
  const end = i >= n;
  const kind = story.scene;
  const sky = useWordsSky(story, page?.n ?? 0, W, Hs, f);
  return (
    <div
      ref={(el) => faceRef(i, el)}
      className="home-sbook-face pointer-events-none absolute inset-0 overflow-hidden [contain:strict]"
      style={{ background: end ? "#141B45" : story.color, visibility: "hidden" }}
      data-sbook-page={end ? "end" : i}
      data-asleep=""
      aria-hidden
      inert
    >
      {end ? (
        <div className="absolute inset-0">
          <EndArt />
        </div>
      ) : (
        kind && page && <Picture f={f} W={W} H={H} story={story} page={page.n} />
      )}
      <div className="absolute inset-x-0 top-0 px-3 pt-3 sm:px-6 sm:pt-5" style={end ? { top: "auto", bottom: H - Hs + endLift(W) } : undefined}>
        {end ? (
          <PitchCard story={story} lang={lang} size={size} href={href} start={start} cardRef={(el) => cardRef(i, el)} />
        ) : (
          page && (
            <Words
              text={page[lang]}
              en={page.en}
              cast={cast}
              lang={lang}
              size={skySize(W, Hs)}
              sky={sky}
              cardRef={(el) => cardRef(i, el)}
              head={
                <>
                  <span className="truncate">{story.title[lang]}</span>
                  <span className="shrink-0 tabular-nums">
                    {i + 1} / {n}
                  </span>
                </>
              }
              foot={
                i === 0 ? (
                  <p data-sbook-hint="" className="mt-[0.35em] text-[0.46em] font-bold text-[var(--accent)] opacity-0 transition-opacity duration-300" aria-hidden>
                    {t.home.try.hint} <span className="home-sbook-arrow inline-block">↓</span>
                  </p>
                ) : undefined
              }
            />
          )
        )}
      </div>
    </div>
  );
});

/** Last value written to each element, so a scroll frame only touches what really changed. */
const written = new WeakMap<Element, Map<string, string | null>>();

/**
 * Set a style property (kebab-case, or a --custom property) or, with an "@" prefix, an
 * attribute (null removes it), but only when the value differs from the last write.
 */
function put(el: HTMLElement | SVGElement, key: string, value: string | null) {
  let m = written.get(el);
  if (!m) written.set(el, (m = new Map()));
  if (m.has(key) && m.get(key) === value) return;
  m.set(key, value);
  if (key[0] === "@") {
    if (value === null) el.removeAttribute(key.slice(1));
    else el.setAttribute(key.slice(1), value);
  } else el.style.setProperty(key, value ?? "");
}

/* ---------- the scroll book ---------- */

/** For a scroll position: the page on show, the page being turned (if any) and how far. */
function where(x: number, pagesAt: number, n: number): { cur: number; turn: number | null; u: number } {
  const pos = x - pagesAt;
  if (pos < 0) return { cur: 0, turn: null, u: 0 };
  const k = Math.floor(pos / PER);
  if (k >= n) return { cur: n, turn: null, u: 0 };
  const u = clamp01((pos - k * PER) / TURN);
  if (u >= 1) return { cur: k + 1, turn: null, u: 1 };
  if (u <= 0) return { cur: k, turn: null, u: 0 };
  return { cur: k, turn: k, u };
}

type View = { cur: number; turn: number | null };

export function ScrollBook({ story, pages, href, start }: { story: Story; pages: DemoPage[]; href: string; start: string }) {
  const t = useT();
  const lang = useLang() as Lang;
  const n = pages.length;
  const L = useMemo(() => bookLength(n), [n]);
  // The demo's pages are all the story the home page has: they say who its characters are.
  const cast = useMemo(() => ({ pages }), [pages]);

  const trackRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const probeRef = useRef<HTMLDivElement>(null);
  const bookRef = useRef<HTMLDivElement>(null);
  const clipRef = useRef<HTMLDivElement>(null);
  const coverRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLDivElement>(null);
  const curlRef = useRef<SVGSVGElement>(null);
  const shadowRef = useRef<SVGPolygonElement>(null);
  const shadeRef = useRef<SVGPolygonElement>(null);
  const shadowGrad = useRef<SVGLinearGradientElement>(null);
  const shadeGrad = useRef<SVGLinearGradientElement>(null);
  const skipRef = useRef<HTMLButtonElement>(null);
  const faces = useRef(new Map<number, HTMLDivElement>());
  const cards = useRef(new Map<number, HTMLDivElement>());

  const [size, setSize] = useState({ W: 0, H: 0, Hs: 0 });
  const dims = useRef(size);
  const [view, setView] = useState<View>({ cur: 0, turn: null });
  const viewRef = useRef(view);
  const xRef = useRef(0);

  const { scrollYProgress } = useScroll({ target: trackRef, offset: ["start start", "end end"] });

  // Measure the stage (100lvh) and the smallest visible height (100svh: with the browser's
  // bars showing). The picture is laid out for the smaller one; the rest is extended ground.
  useLayoutEffect(() => {
    const stage = stageRef.current;
    const probe = probeRef.current;
    if (!stage || !probe) return;
    const measure = () => {
      const W = stage.clientWidth;
      const H = stage.clientHeight;
      const Hs = Math.min(H, probe.clientHeight || H);
      if (W === dims.current.W && H === dims.current.H && Hs === dims.current.Hs) return;
      dims.current = { W, H, Hs };
      setSize({ W, H, Hs });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(stage);
    ro.observe(probe);
    return () => ro.disconnect();
  }, []);

  /** The parts that depend on which pages are mounted: the curl and the words. */
  const paint = useCallback(
    (x: number, u: number) => {
    const { W, H } = dims.current;
    const { cur, turn } = viewRef.current;
    for (const [i, el] of faces.current) {
      const shown = i === cur || (turn !== null && i === turn + 1);
      put(el, "visibility", shown ? "visible" : "hidden");
      put(el, "z-index", turn !== null && i === turn ? "20" : "10");
      put(el, "@data-asleep", shown ? null : "");
      put(el, "@inert", !shown || turn !== null ? "" : null);
      put(el, "@aria-hidden", shown && turn === null ? "false" : "true");
    }
    // Words light up one after another as their page settles.
    for (const [i, card] of cards.current) {
      const arrive = i === 0 ? GROW * 0.85 : L.pagesAt + (i - 1) * PER + TURN;
      const words = Number(card.dataset.words);
      // The last page's parts come in more slowly, one after another.
      const lit = clamp01((x - arrive + 0.14) / (i >= n ? 0.6 : 0.34)) * (words + 1);
      put(card, "--lit", lit.toFixed(1));
    }
    // The hint fades once the first page has been turned.
    const hint = stageRef.current?.querySelector<HTMLElement>("[data-sbook-hint]");
    if (hint) put(hint, "opacity", x > GROW * 0.8 && x < L.pagesAt + TURN * 0.5 ? "1" : "0");
    if (skipRef.current) put(skipRef.current, "opacity", x < L.closeAt + CLOSE * 0.4 ? "1" : "0");

    const front = turn !== null ? faces.current.get(turn) : undefined;
    const under = turn !== null ? faces.current.get(turn + 1) : undefined;
    const back = backRef.current;
    const svg = curlRef.current;
    if (turn === null || !front || !back || !svg) {
      for (const el of faces.current.values()) {
        put(el, "clip-path", "");
        put(el, "opacity", "");
        put(el, "transform", "");
      }
      if (back) put(back, "visibility", "hidden");
      if (svg) put(svg, "visibility", "hidden");
      stageRef.current?.classList.remove("lali-turning");
      return;
    }
    stageRef.current?.classList.add("lali-turning");
    const P = cornerPath(ease(u), W, H, H);
    const c = computeCurl(constrain(P, W, H, H), W, H, H);
    put(front, "clip-path", polygon(c.front));
    put(front, "opacity", "");
    put(front, "transform", "");
    put(back, "visibility", c.lifted.length > 2 ? "visible" : "hidden");
    put(back, "transform", backTransform(c, W));
    put(back, "clip-path", backClip(c, W));
    if (under) {
      put(under, "clip-path", "");
      put(under, "opacity", (0.55 + 0.45 * Math.min(1, c.t * 1.6)).toFixed(3));
      put(under, "transform", `translate3d(${((1 - c.t) * 18).toFixed(1)}px,0,0)`);
    }
    put(svg, "visibility", "visible");
    const fade = Math.min(1, (1 - c.t) * 5, c.depth / 30);
    const reach = Math.min(c.depth, W * 0.45) + 1;
    const m = { x: c.M.x + W, y: c.M.y };
    if (shadowRef.current && shadowGrad.current) {
      shadowRef.current.setAttribute("points", points(c.lifted, W));
      put(shadowRef.current, "opacity", fade.toFixed(3));
      const g = shadowGrad.current;
      g.setAttribute("x1", String(m.x));
      g.setAttribute("y1", String(m.y));
      g.setAttribute("x2", String(m.x + c.n.x * reach * 0.8));
      g.setAttribute("y2", String(m.y + c.n.y * reach * 0.8));
    }
    if (shadeRef.current && shadeGrad.current) {
      shadeRef.current.setAttribute("points", points(c.flap, W));
      put(shadeRef.current, "opacity", fade.toFixed(3));
      const g = shadeGrad.current;
      g.setAttribute("x1", String(m.x));
      g.setAttribute("y1", String(m.y));
      g.setAttribute("x2", String(m.x - c.n.x * reach));
      g.setAttribute("y2", String(m.y - c.n.y * reach));
    }
  },
    [L, n],
  );

  /** Write one scroll position onto the stage. */
  const apply = useCallback(
    (x: number) => {
      const { W } = dims.current;
      if (!W) return;
      const book = bookRef.current;
      const clip = clipRef.current;
      const cover = coverRef.current;
      if (!book || !clip || !cover) return;

      // Grow and shrink: the card is the full-screen book, scaled down.
      const s0 = Math.max(0.4, Math.min(0.62, 760 / W));
      let full: number;
      let open: number;
      if (x < L.closeAt) {
        const g = clamp01(x / GROW);
        full = ease(clamp01(g / 0.95));
        open = ease(clamp01((g - 0.12) / 0.6));
      } else {
        const c = clamp01((x - L.closeAt) / CLOSE);
        full = 1 - ease(clamp01(c / 0.8));
        open = 1 - ease(clamp01((c - 0.25) / 0.6));
      }
      const s = s0 + (1 - s0) * full;
      // While the cover is open and the book is small, slide it so the open spread is centred.
      const shift = (W * s * 0.5) * open * (1 - full);
      put(book, "transform", `translate3d(${shift.toFixed(1)}px,0,0) scale(${s.toFixed(4)})`);
      const radius = `${((28 * (1 - full)) / s).toFixed(1)}px`;
      put(clip, "border-radius", radius);
      put(cover, "border-radius", radius);
      const coverGone = open > 0.999;
      put(cover, "transform", coverGone ? "none" : `perspective(${(W * 2.4).toFixed(0)}px) rotateY(${(-180 * open).toFixed(2)}deg)`);
      put(cover, "visibility", coverGone ? "hidden" : "visible");
      put(cover, "@data-asleep", coverGone ? "" : null);
      put(document.documentElement, "@data-book-full", full > 0.985 && x > 0.5 && x < L.total - 0.05 ? "" : null);

      // Which page shows, and which one is turning.
      const { cur, turn, u } = where(x, L.pagesAt, n);
      const prev = viewRef.current;
      if (prev.cur !== cur || prev.turn !== turn) {
        viewRef.current = { cur, turn };
        setView({ cur, turn });
        // The layout effect below finishes this frame once the pages are mounted.
        return;
      }
      paint(x, u);
    },
    [L, n, paint],
  );

  const position = useCallback((p: number) => p * L.total, [L]);

  useMotionValueEvent(scrollYProgress, "change", (p) => {
    xRef.current = position(p);
    apply(xRef.current);
  });

  // After a resize or a change of pages: lay everything out again for the current scroll.
  useLayoutEffect(() => {
    xRef.current = position(scrollYProgress.get());
    apply(xRef.current);
    const x = xRef.current;
    paint(x, where(x, L.pagesAt, n).u);
  }, [size, view, apply, paint, position, scrollYProgress, L, n]);

  useEffect(() => () => document.documentElement.removeAttribute("data-book-full"), []);

  const setFace = useCallback((i: number, el: HTMLDivElement | null) => {
    if (el) faces.current.set(i, el);
    else faces.current.delete(i);
  }, []);
  const setCard = useCallback((i: number, el: HTMLDivElement | null) => {
    if (el) cards.current.set(i, el);
    else cards.current.delete(i);
  }, []);

  /** Skip: go straight to what comes after the book. */
  const skip = () => {
    const track = trackRef.current;
    if (!track) return;
    const after = document.getElementById("after-book");
    const y = track.getBoundingClientRect().bottom + window.scrollY;
    window.scrollTo({ top: y, behavior: "instant" });
    after?.focus({ preventScroll: true });
  };

  const { W, H, Hs } = size;
  // The page on show and its neighbours (the turn reveals the next; scrolling back needs the last).
  const mounted = W ? [view.cur - 1, view.cur, view.cur + 1].filter((i) => i >= 0 && i <= n) : [];

  return (
    <div
      ref={trackRef}
      className="home-sbook-track relative"
      style={{ "--sbook-len": L.total } as CSSProperties}
      data-scroll-book=""
    >
      <div ref={stageRef} className="home-sbook-stage sticky top-0 h-[100lvh] w-full overflow-hidden" role="region" aria-roledescription="book" aria-label={t.home.try.label}>
        <div ref={probeRef} className="pointer-events-none invisible absolute left-0 top-0 h-[100svh] w-px" aria-hidden />
        <div ref={bookRef} className="home-sbook-book pointer-events-none absolute inset-0 origin-center will-change-transform">
          <div ref={clipRef} className="absolute inset-0 overflow-hidden rounded-[48px] bg-[#2a2414] shadow-[0_40px_80px_-30px_rgba(27,42,78,.6)]">
            {mounted.map((i) => (
              <Face key={i} i={i} n={n} story={story} page={pages[i] ?? null} lang={lang} W={W} H={H} Hs={Hs} href={href} start={start} cast={cast} faceRef={setFace} cardRef={setCard} />
            ))}
            {/* the back of the turning page */}
            <div
              ref={backRef}
              className="absolute top-0 z-30 bg-[linear-gradient(100deg,#F4ECD8,#FFFDF6_60%,#EFE4CA)]"
              style={{ left: -W, width: W, height: H, transformOrigin: "0 0", visibility: "hidden" }}
              aria-hidden
            />
            {/* light and shade on the turning page */}
            <svg ref={curlRef} className="pointer-events-none absolute top-0 z-40 overflow-visible" style={{ left: -W, width: 2 * W || 1, height: H || 1, visibility: "hidden" }} aria-hidden>
              <defs>
                <linearGradient ref={shadowGrad} id="home-curl-shadow" gradientUnits="userSpaceOnUse">
                  <stop offset="0" stopColor="#1B1408" stopOpacity={0.42} />
                  <stop offset="0.35" stopColor="#1B1408" stopOpacity={0.12} />
                  <stop offset="1" stopColor="#1B1408" stopOpacity={0} />
                </linearGradient>
                <linearGradient ref={shadeGrad} id="home-curl-shade" gradientUnits="userSpaceOnUse">
                  <stop offset="0" stopColor="#000" stopOpacity={0.32} />
                  <stop offset="0.05" stopColor="#000" stopOpacity={0.08} />
                  <stop offset="0.16" stopColor="#fff" stopOpacity={0.42} />
                  <stop offset="0.34" stopColor="#fff" stopOpacity={0.06} />
                  <stop offset="0.75" stopColor="#000" stopOpacity={0.06} />
                  <stop offset="1" stopColor="#000" stopOpacity={0.2} />
                </linearGradient>
              </defs>
              <polygon ref={shadowRef} fill="url(#home-curl-shadow)" />
              <polygon ref={shadeRef} fill="url(#home-curl-shade)" />
            </svg>
          </div>
          {/* the cover, which swings open to the left */}
          <div ref={coverRef} className="home-sbook-cover absolute inset-0 z-50 origin-left [transform-style:preserve-3d]" aria-hidden>
            <div className="absolute inset-0 [backface-visibility:hidden]">
              <CoverFront story={story} scale={W ? Math.max(1, Math.min(2.6, Math.min(W, Hs) / 380)) : 1} />
            </div>
            <div className="absolute inset-0 [backface-visibility:hidden] [transform:rotateY(180deg)]">
              <CoverBack color={story.color} />
            </div>
          </div>
        </div>
        <button
          ref={skipRef}
          type="button"
          onClick={skip}
          className="absolute bottom-[calc(100lvh-100svh+16px)] left-3 z-10 rounded-full bg-white/85 px-3.5 py-1.5 text-sm font-bold text-ink shadow-[0_4px_14px_-6px_rgba(27,42,78,.5)] transition-opacity duration-300 hover:bg-white sm:left-5"
        >
          {t.home.try.skip} ↓
        </button>
      </div>
    </div>
  );
}

/* ---------- with reduced motion: the same book, still ---------- */

export function StillBook({ story, pages, href, start }: { story: Story; pages: DemoPage[]; href: string; start: string }) {
  const t = useT();
  const lang = useLang() as Lang;
  const [i, setI] = useState(0);
  const n = pages.length;
  const end = i >= n;
  const page = pages[Math.min(i, n - 1)];
  const cast = useMemo(() => ({ pages }), [pages]);
  const boxRef = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(0);
  // Hidden (without reduced motion) it measures 0 and draws nothing; it is measured once it shows.
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => setW(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Upright screens get a taller page, so the words keep the sky above the picture.
  const H = Math.round(W < 640 ? Math.min(W * 1.35, 600) : Math.min(W * 0.62, 640));
  const f = useMemo(() => frame(W || 1, H || 1), [W, H]);
  const sky = useWordsSky(story, page.n, W, H, f);
  return (
    <div className="home-sbook-still mx-auto max-w-5xl px-4" data-still-book="">
      <div
        ref={boxRef}
        className="relative overflow-hidden rounded-[26px] shadow-[0_20px_50px_-24px_rgba(27,42,78,.55)]"
        style={{ background: end ? "#141B45" : story.color, minHeight: H || undefined }}
        data-still-page={end ? "end" : i}
        aria-live="polite"
      >
        {W > 0 &&
          (end ? (
            <>
              <div className="absolute inset-0">
                <EndArt />
              </div>
              {/* The pitch card sits low on the night sky; on a narrow screen the page grows to hold it. */}
              <div className="relative flex flex-col justify-end px-3 pb-3 sm:px-6 sm:pb-5" style={{ minHeight: H, paddingTop: Math.round(H * 0.3) }}>
                <PitchCard story={story} lang={lang} size={wordSize(W, H, lang)} href={href} start={start} lit />
              </div>
            </>
          ) : (
            <>
              <Picture f={f} W={W} H={H} story={story} page={page.n} />
              <div className="absolute inset-x-0 top-0 px-3 pt-3 sm:px-6 sm:pt-5">
                <Words
                  text={page[lang]}
                  en={page.en}
                  cast={cast}
                  lang={lang}
                  size={skySize(W, H)}
                  sky={sky}
                  still
                  head={
                    <>
                      <span className="truncate">{story.title[lang]}</span>
                      <span className="shrink-0 tabular-nums">{t.home.try.pageOf(i + 1, n)}</span>
                    </>
                  }
                />
              </div>
            </>
          ))}
      </div>
      <div className="flex items-center justify-between pt-4">
        <button type="button" className="btn btn-plain !px-4 !py-2 !text-base disabled:opacity-40" disabled={i === 0} onClick={() => setI(i - 1)}>
          ← {t.home.try.prev}
        </button>
        <button type="button" className="btn btn-primary !px-4 !py-2 !text-base disabled:opacity-40" disabled={end} onClick={() => setI(i + 1)}>
          {t.home.try.next} →
        </button>
      </div>
    </div>
  );
}
