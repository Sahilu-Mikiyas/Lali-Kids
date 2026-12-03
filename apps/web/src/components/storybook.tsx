"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { animate, motion, useMotionValue, useTransform, type AnimationPlaybackControls, type MotionValue } from "motion/react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";

import type { Lang, Story } from "@/content/stories";
import { setAmbience } from "@/lib/ambient";
import { rememberBookLang, useBookLang } from "@/lib/book-lang";
import { confetti } from "@/lib/confetti";
import { backClip, backTransform, computeCurl, constrain, cornerPath, points, polygon, type Pt } from "@/lib/page-curl";
import { playPageTurn, setPageSoundMuted, usePageSoundMuted } from "@/lib/page-sound";
import { finishStory, useStars } from "@/lib/progress";
import { playTapSound } from "@/lib/tap-sound";
import { askForTilt, useDepth } from "@/lib/use-depth";
import { useMedia } from "@/lib/use-media";
import { useReadAlong } from "@/lib/use-read-along";
import { useNarration, type Clip } from "@/lib/narration/client";
import { timesFit } from "@/lib/narration/shared";
import { useMicListen, useReaderInfo } from "@/lib/read-aloud/client";
import { readThreshold } from "@/lib/read-aloud/match";
import { useMicReader } from "@/lib/read-aloud/use-mic-reader";
import { useLang } from "@/i18n/provider";
import { cleanName, fillName, hasName, nameWords, storyPath, withName } from "@/lib/story-path";
import { nameTones } from "@/lib/story-names";
import { dict } from "@/i18n/dict";
import { inApp, tellApp } from "@/lib/in-app";
import { earnedStickers, goldenStickerId, MILESTONES, storyStickerId } from "@/lib/stickers/catalog";
import { currentBasis, recordFind, recordFinish, recordRead, syncStickers, useFindHints } from "@/lib/stickers/store";
import { useFamilyVoices } from "@/lib/voices/client";
import type { FamilyVoice } from "@/lib/voices/shared";
import { Bee, BeeShape, STAR_PATH } from "./characters";
import { FindCounter, HiddenLali } from "./find-lali";
import { StickerBookButton, StickerReward, type RewardSticker } from "./stickers/sticker-reward";
import { ambienceFor } from "./book/ambience";
import { Arrow, Icon, LangToggle, PageDots, RoundButton } from "./book/controls";
import { MicButton, MicPanel } from "./book/mic-reader";
import { CoverBack } from "./book/cover";
import { BleedArt, END_SKY, EndArt, PageArt } from "./book/page-art";
import { fallbackEdges, loadEdges, useEdges, type Rect } from "./book/bleed";
import { skyFor, SkyGlow, skyOn, skyProps } from "./book/sky";
import { leafLayout, NO_INSET, type Insets, type LeafLayout } from "./book/leaf-layout";
import { READER } from "./book/reader-words";
import { TapZone } from "./book/tappable";
import { BookplateArt, BookplateText, ChoiceButtons, ChoicePrompt, PLATE, type ChoiceState } from "./book/choices";

export { PageArt };

// The grown-ups' recorder only opens on request, so its code loads then (not with every story).
const RecordVoiceModal = dynamic(() => import("./voice/record-voice").then((m) => m.RecordVoiceModal), { ssr: false });

/** Page shape on a two-page spread (width / height). */
const PAGE_ASPECT = 1.18;
const TURN_MS = 820;
/** The full-screen book's buttons fade after this long without a touch, a move or a key. */
const IDLE_MS = 3500;
const LANGS: Lang[] = ["en", "am"];
/** Sparkles kept ready for the page turn (reused round-robin). */
const SPARKS = 18;

/** The words' face: on the sky, the storybook faces (Playpen Sans, Noto Sans Ethiopic); else the site's. */
function textFont(lang: Lang, sky = false) {
  if (sky) return lang === "am" ? "lali-story-am" : "lali-story-en";
  return lang === "am" ? "font-ethiopic" : "font-body";
}

/**
 * Both languages stacked in the same spot: the chosen one shows, and switching cross-fades
 * in place. The box is as big as the longer of the two, so nothing around it moves.
 */
function Swap({ lang, block = false, className = "", layerClass = "", children }: { lang: Lang; block?: boolean; className?: string; layerClass?: string; children: (l: Lang) => ReactNode }) {
  const Box = block ? "div" : "span";
  return (
    <Box className={`${block ? "grid" : "inline-grid"} ${className}`}>
      {LANGS.map((l) => (
        <Box
          key={l}
          aria-hidden={l !== lang || undefined}
          className={`lali-lang-layer [grid-area:1/1] ${l === "am" ? "font-ethiopic" : ""} ${l === lang ? "" : "pointer-events-none -translate-y-[0.15em] opacity-0"} ${layerClass}`}
        >
          {children(l)}
        </Box>
      ))}
    </Box>
  );
}

/* ---------- page faces ---------- */

/** Find Lali, as the reader runs it: which pages she was found on during this read. */
type Finder = {
  found: Set<number>;
  hints: boolean;
  onFind: (page: number) => void;
  bump: number;
  lang: Lang;
  /** Pages on this read's path, and on how many of them she was found (story choices skip pages). */
  total: number;
  count: number;
};

function ArtFace({
  story,
  page,
  gutter = "right",
  tap = false,
  finder,
  choice,
  lang = "en",
  fontSize,
  bleed,
}: {
  story: Story;
  page: number;
  gutter?: "right" | "none";
  tap?: boolean;
  finder?: Finder;
  /** On a page with choices: the picture buttons sit on the picture. */
  choice?: ChoiceState;
  lang?: Lang;
  fontSize?: number;
  /** The full-screen reader: the picture fills the whole page edge to edge. */
  bleed?: Bleed;
}) {
  const end = page >= story.pages.length;
  const plate = page === PLATE;
  const art = bleed ? (
    <BleedArt story={story} page={page} what={end ? "end" : plate ? "plate" : "page"} w={bleed.w} h={bleed.h} region={bleed.layout.region} anchorY={bleed.layout.anchorY} fit={bleed.layout.fit} />
  ) : end ? (
    <EndArt />
  ) : plate ? (
    <BookplateArt story={story} />
  ) : (
    <PageArt story={story} page={page} />
  );
  // Lali, her counter and the choice buttons stay where the picture is free: not under the
  // words panel, nor under the buttons around the edge of the screen.
  const o = bleed?.overlay;
  const extras = (
    <>
      {/* Lali hides in the picture; she's clipped by it, so she never covers the words. */}
      {finder && !end && !plate && (
        <HiddenLali story={story} page={page} live={tap} found={finder.found.has(page)} hints={finder.hints} onFind={finder.onFind} lang={finder.lang} />
      )}
      {finder && !end && !plate && tap && !bleed && <FindCounter found={finder.count} total={finder.total} lang={finder.lang} bump={finder.bump} />}
      {choice && !end && !plate && !bleed && (
        <div className="absolute inset-x-0 bottom-0 z-[8] bg-gradient-to-t from-black/45 via-black/20 to-transparent p-[0.5em] pt-[1.6em]" style={{ fontSize }}>
          <ChoiceButtons story={story} page={page} lang={lang} live={tap} choice={choice} />
        </div>
      )}
    </>
  );
  // On a full-screen page the choices sit along the bottom of the free part of the picture,
  // clear of the arrows and dots, on a shade that melts into the picture at its ends.
  const r = bleed?.layout.region;
  const landscape = bleed?.layout.mode === "landscape";
  const choices =
    bleed && r && choice && !end && !plate ? (
      <div
        className={`absolute z-[8] bg-gradient-to-t from-black/45 via-black/20 to-transparent pt-[1.6em] ${landscape ? "[mask-image:linear-gradient(to_right,#000_80%,transparent)]" : ""}`}
        style={{
          left: 0,
          width: r.x + r.w,
          top: Math.max(bleed.overlay.y, r.y + r.h - 300),
          height: Math.min(300, r.y + r.h - bleed.overlay.y),
          display: "flex",
          alignItems: "flex-end",
          paddingLeft: Math.max(8, r.x + 8),
          paddingRight: landscape ? 24 : 8,
          // (above the arrows and dots along the bottom, in landscape)
          paddingBottom: landscape ? r.y + r.h - (bleed.overlay.y + bleed.overlay.h) : 10,
          fontSize: Math.min(fontSize ?? 18, 19),
        }}
      >
        <div className="w-full">
          {/* (a phone held sideways: one low row, each choice a little picture beside its name) */}
          <ChoiceButtons story={story} page={page} lang={lang} live={tap} choice={choice} compact={bleed.layout.short} />
        </div>
      </div>
    ) : null;
  return (
    <div className="relative h-full w-full overflow-hidden" style={{ background: story.color }} data-art-face={end ? "end" : plate ? "plate" : page} data-live={tap ? "" : undefined}>
      <TapZone enabled={tap}>{art}</TapZone>
      {o ? (
        <div className="pointer-events-none absolute overflow-hidden [&>*:not(.pointer-events-none)]:pointer-events-auto" style={{ left: o.x, top: o.y, width: o.w, height: o.h }}>
          {extras}
        </div>
      ) : (
        extras
      )}
      {choices}
      {bleed && finder && !end && !plate && tap && (
        <div className="pointer-events-none absolute" style={{ left: bleed.counter.x, top: bleed.counter.y, width: 280 }}>
          <FindCounter found={finder.count} total={finder.total} lang={finder.lang} bump={finder.bump} />
        </div>
      )}
      {gutter === "right" && <div className="pointer-events-none absolute inset-y-0 right-0 w-12 bg-gradient-to-l from-black/30 to-transparent" />}
    </div>
  );
}

/** How a full-screen page is laid out (see leafLayout), plus where Lali and her counter may go. */
type Bleed = { w: number; h: number; layout: LeafLayout; overlay: Rect; counter: { x: number; y: number } };

function PageHeader({ story, num, of, lang, sky = false }: { story: Story; num: number; of: number; lang: Lang; sky?: boolean }) {
  return (
    <div className={`flex items-center justify-between gap-3 font-bold ${sky ? "lali-sky-head text-[0.56em]" : "text-[0.8em] text-[#7A6A45]"}`}>
      <Swap lang={lang} className="min-w-0" layerClass="truncate">
        {(l) => <span className={l === "am" ? "font-ethiopic" : "font-display"}>{story.title[l]}</span>}
      </Swap>
      <span className="shrink-0 tabular-nums">
        {num} / {of}
      </span>
    </div>
  );
}

function StarIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path d={STAR_PATH} fill="#FFC83D" stroke="#C98A0A" strokeWidth={1.2} strokeLinejoin="round" />
    </svg>
  );
}

/** Where "back" goes when the book was opened from somewhere else (a learning package's path). */
const BackHref = createContext<string | null>(null);

function MoreStoriesLink({ lang, href }: { lang: Lang; href?: string }) {
  const fromContext = useContext(BackHref);
  const back = href ?? fromContext ?? undefined;
  return (
    <Link
      href={back ?? "/stories"}
      className="btn btn-primary"
      onClick={(e) => {
        if (tellApp({ type: "lali:close" })) e.preventDefault();
        else if (back) leaveClassroom(e, back);
      }}
    >
      <Swap lang={lang}>{(l) => READER[l].more}</Swap>
    </Link>
  );
}

function StickersLink({ lang }: { lang: Lang }) {
  return (
    <Link
      href="/stickers"
      className="btn btn-plain"
      data-end-stickers=""
      onClick={(e) => {
        if (tellApp({ type: "lali:stickers" })) e.preventDefault();
      }}
    >
      <Swap lang={lang}>{(l) => dict[l].stickers.myBook}</Swap>
    </Link>
  );
}

const noSubscribe = () => () => {};

/**
 * On a classroom tablet, going back to the class shelf loads the page afresh, so nothing the
 * reader learnt about this pupil (their name, stickers) carries over to the next child.
 */
function leaveClassroom(e: { preventDefault: () => void }, href: string) {
  e.preventDefault();
  window.location.assign(href);
}

/** The story's printable activities. Not shown inside the Lali app, whose web view can't print. */
function ActivitiesLink({ lang, storyId, className = "btn btn-plain" }: { lang: Lang; storyId: string; className?: string }) {
  const app = useSyncExternalStore(noSubscribe, inApp, () => false);
  if (app || !storyId) return null;
  return (
    <Link href={`/stories/${storyId}/activities`} className={className} data-end-activities="">
      <span aria-hidden>🖍️</span> <Swap lang={lang}>{(l) => dict[l].packs.activities}</Swap>
    </Link>
  );
}

function EndText({
  storyId,
  lang,
  interactive,
  onAgain,
  starLanded,
  finds,
  readAloud,
  name,
  chosen,
  canTryOther,
  classroom,
  sky = false,
  wide = false,
}: {
  /** On the night sky (no card): light ink. */
  sky?: boolean;
  /** A phone held sideways: the parts side by side, in two columns, so nothing has to scroll. */
  wide?: boolean;
  storyId: string;
  lang: Lang;
  interactive: boolean;
  onAgain: () => void;
  starLanded: boolean;
  /** The reading child's name, when known. */
  name?: string | null;
  /** The labels of the choices made on this read ("You chose …!"). */
  chosen?: Record<Lang, string>[];
  /** Some choice still has a way the child hasn't tried. */
  canTryOther?: boolean;
  /** On a classroom tablet: back to the class shelf, no sticker book or printables. */
  classroom?: { shelfHref: string } | null;
  /** How many pages Lali was found on this time. */
  finds?: { found: number; total: number };
  /** Pages the child read aloud this time (reader stars). */
  readAloud?: { read: number; total: number };
}) {
  const stars = useStars();
  // The new star is counted when the flying star lands.
  const shown = starLanded ? stars : Math.max(0, stars - 1);
  const gap = wide ? "gap-[0.35em]" : chosen?.length ? "gap-[0.4em]" : "gap-[0.55em]";
  // Two columns when wide (The End, the name, the choices made, the star and its words; then how often she
  // was found, the pages read aloud and the buttons), else one.
  const col = wide ? `flex min-w-0 flex-col items-center justify-center ${gap}` : "contents";
  return (
    <div className={`flex-1 text-center ${wide ? "grid grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] items-center gap-x-[0.8em]" : `flex flex-col items-center justify-center ${gap}`}`} data-end-wide={wide ? "" : undefined}>
      <div className={col}>
        <p className={`font-display font-black leading-none ${sky ? "text-[var(--accent)]" : "text-coral"} ${chosen?.length ? "text-[1.8em]" : "text-[2.2em]"}`}>
          <Swap lang={lang}>{(l) => READER[l].theEnd}</Swap>
        </p>
        {name && (
          <p className={`font-display text-[1.15em] font-black ${sky ? "text-[var(--ink)]" : "text-ink"}`} data-end-name={name}>
            <Swap lang={lang}>{(l) => dict[l].storyName.wellDone(name)}</Swap>
          </p>
        )}
        {chosen && chosen.length > 0 && (
          <p className="rounded-[1em] bg-[#FFF1C9] px-3 py-1 text-[0.8em] font-black leading-snug text-[#7A3E00]" data-end-chosen="">
            <Swap lang={lang}>{(l) => dict[l].choices.youChose(chosen.map((c) => (l === "en" ? c[l].charAt(0).toLowerCase() + c[l].slice(1) : c[l])).join(` ${dict[l].choices.and} `))}</Swap>
            {interactive && canTryOther && (
              <span className="block text-[0.9em] font-bold text-[#A0661A]" data-end-try-other="">
                <Swap lang={lang}>{(l) => dict[l].choices.tryOther}</Swap>
              </span>
            )}
          </p>
        )}
        {interactive && (
          <div
            data-star-counter=""
            className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-1 font-display text-[1.15em] font-black text-ink shadow-[0_3px_0_rgba(27,42,78,.15)]"
            aria-label={`${shown} stars`}
          >
            <StarIcon className="h-[1.3em] w-[1.3em]" />
            <span className="tabular-nums">{shown}</span>
          </div>
        )}
        <p className="max-w-xs text-[0.85em]">
          <Swap lang={lang}>
            {(l) => (
              <>
                {READER[l].finished}
                {interactive && stars > 0 && (
                  // Room is kept for it, so nothing moves when the star lands.
                  <span className={`transition-opacity duration-500 ${starLanded ? "" : "opacity-0"}`}> {READER[l].starsNow(stars)}</span>
                )}
              </>
            )}
          </Swap>
        </p>
      </div>
      <div className={col}>
        {interactive && finds && (
          <p className={`flex items-center gap-1.5 rounded-full ${sky ? "bg-[#FFF1C9]" : "bg-gold/20"} px-3 py-1 text-[0.8em] font-bold text-[#7A3E00]`} data-end-finds="">
            <svg viewBox="0 0 40 40" className="h-[1.4em] w-[1.4em] shrink-0" aria-hidden>
              <BeeShape />
            </svg>
            <Swap lang={lang}>
              {(l) =>
                finds.found === 0
                  ? dict[l].findLali.endingNone
                  : finds.found >= finds.total
                    ? dict[l].findLali.endingAll(finds.total)
                    : dict[l].findLali.ending(finds.found, finds.total)
              }
            </Swap>
          </p>
        )}
        {interactive && readAloud && readAloud.read > 0 && (
          <p className="flex items-center gap-1.5 rounded-full bg-[#DDF5D9] px-3 py-1 text-[0.8em] font-bold text-[#13723F]" data-end-read-aloud={readAloud.read}>
            <span aria-hidden className="tracking-[-0.2em]">
              {"⭐".repeat(Math.min(5, readAloud.read))}
            </span>
            <Swap lang={lang}>{(l) => (readAloud.read >= readAloud.total ? dict[l].mic.readAll : dict[l].mic.readPages(readAloud.read))}</Swap>
          </p>
        )}
        {interactive && (
          <div className={`flex flex-wrap justify-center ${wide ? "gap-2 text-[15px]" : "gap-3 text-base"}`}>
            <button type="button" className={`btn btn-plain ${canTryOther ? "choice-glow" : ""}`} onClick={onAgain} data-read-again="">
              <Swap lang={lang}>{(l) => READER[l].readAgain}</Swap>
            </button>
            {!classroom && <StickersLink lang={lang} />}
            <MoreStoriesLink lang={lang} href={classroom?.shelfHref} />
            {!classroom && (
              <ActivitiesLink
                lang={lang}
                storyId={storyId}
                className={`self-center rounded-full px-2 py-1 text-[0.85em] font-bold underline decoration-2 underline-offset-4 ${sky ? "text-[var(--ink)] decoration-[var(--accent)]" : "text-blue hover:text-ink"}`}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

type WordMode = "hidden" | "arrive" | "swap";

/** The words of a page. When live, the read-along works: tap a word, or "Read to me". */
function TextFace({
  story,
  page,
  lang,
  live,
  onRead,
  onAgain,
  fontSize,
  shadow = "left",
  reduce,
  starLanded = false,
  finds,
  voice,
  voiceCount = 0,
  onNextVoice,
  clip = null,
  micListen = false,
  micThreshold = 0.7,
  onReadAloud,
  readAloud,
  pos = page,
  count = story.pages.length,
  name = null,
  choice,
  chosen,
  canTryOther,
  classroom,
  leaf,
}: {
  /** In the full-screen reader: the page's layout. The words sit on the picture's sky, with no card. */
  leaf?: LeafLayout;
  story: Story;
  page: number;
  lang: Lang;
  live: boolean;
  onRead: () => void;
  onAgain: () => void;
  fontSize: number;
  shadow?: "left" | "none";
  reduce: boolean;
  starLanded?: boolean;
  finds?: { found: number; total: number };
  /** A family member's recording of this story, read with "Read by Grandma ♥". */
  voice?: FamilyVoice | null;
  voiceCount?: number;
  onNextVoice?: () => void;
  /** Voice-actor narration of this page in this language, if any: "Read to me" plays it. */
  clip?: Clip | null;
  /** A grown-up let the browser's speech service listen to the child read. */
  micListen?: boolean;
  micThreshold?: number;
  onReadAloud?: (page: number, how: "listened" | "recorded") => void;
  readAloud?: { read: number; total: number };
  /** Where this page is on the read's path, and how many pages the path has (for "3 / 10"). */
  pos?: number;
  count?: number;
  /** The reading child's name for `{name}` (null: "friend"). */
  name?: string | null;
  /** On a page with choices: what was picked, which ways were tried, and how to choose. */
  choice?: ChoiceState;
  chosen?: Record<Lang, string>[];
  canTryOther?: boolean;
  classroom?: { shelfHref: string } | null;
}) {
  const end = page >= story.pages.length;
  const plate = page === PLATE;
  const raw = end || plate ? "" : story.pages[page][lang];
  // `{name}` becomes the child's name; the mic counts the name however it is heard.
  const named = useMemo(() => nameWords(raw, name, lang), [raw, name, lang]);
  const text = named.text;
  // Narration first (exactly on its word times when they fit this text), else the browser's voice.
  const own = useReadAlong(text, lang, onRead, end ? null : (clip?.url ?? null), {
    wordTimes: clip && timesFit(clip.wordTimes, text) ? clip.wordTimes : null,
    durationMs: clip?.durationMs ?? null,
  });
  const mic = useMicReader({
    text,
    lang,
    live: live && !end,
    wantListen: micListen,
    threshold: micThreshold,
    onRead: (how) => onReadAloud?.(page, how),
    names: named.nameAt.size ? named.nameAt : undefined,
  });
  // A family recording of this page plays instead of the browser's voice when there is one.
  const familyUrl = end || plate ? null : (voice?.pages[lang]?.[page] ?? null);
  const family = useReadAlong(text, lang, onRead, familyUrl);
  const [usedFamily, setUsedFamily] = useState(true);
  const ra = family.reading || (!own.reading && usedFamily && familyUrl) ? family : own;
  const { words, active, silent, speakWord } = { ...own, active: ra.active, silent: ra.silent };
  const reading = own.reading || family.reading;
  const ownStop = own.stop;
  const familyStop = family.stop;
  const stop = useCallback(() => {
    ownStop();
    familyStop();
  }, [ownStop, familyStop]);
  const readOwn = () => {
    familyStop();
    setUsedFamily(false);
    own.start();
  };
  const readFamily = () => {
    ownStop();
    setUsedFamily(true);
    family.start();
  };
  const [popped, setPopped] = useState(-1);
  // The words arrive the first time this page lies open...
  const [opened, setOpened] = useState(live);
  if (live && !opened) setOpened(true);
  // ...and each switch of language brings the other language's words in afresh.
  const [shownLang, setShownLang] = useState(lang);
  const [gen, setGen] = useState<Record<Lang, number>>({ en: 0, am: 0 });
  if (lang !== shownLang) {
    setShownLang(lang);
    if (opened) setGen((g) => ({ ...g, [lang]: g[lang] + 1 }));
  }
  useEffect(() => {
    if (!live) stop();
  }, [live, stop]);

  /* ----- on the sky: the look behind the words, names in colour, and a size that fits ----- */
  const sky = Boolean(leaf);
  const picture = !end && !plate && Boolean(story.pictures?.[page]);
  const sampled = useEdges(leaf?.kind === "sky" ? story.scene : undefined, page);
  const look = useMemo(() => {
    if (!leaf) return null;
    if (end) return skyOn(END_SKY);
    if (plate || leaf.kind !== "sky") return skyOn(story.color, picture);
    return skyFor(leaf.panel, leaf.fit, sampled ?? fallbackEdges(story.color));
  }, [leaf, end, plate, picture, story.color, sampled]);
  const tones = sky && !end && !plate ? nameTones(story, words, lang, story.pages[page].en, named.nameAt) : [];
  // A long page shrinks its words step by step until they fit the sky, never below the old card's
  // size. The End keeps a steady size, except on a phone held sideways, where it may come down a
  // little (its pills and buttons keep their own sizes) rather than scroll.
  const start = !leaf ? fontSize : end || plate ? leaf.minFont * (leaf.mode === "landscape" ? 1.05 : 1) : leaf.font;
  const floor = !leaf ? fontSize : end && leaf.short ? leaf.minFont * 0.9 : end || plate ? start : leaf.minFont;
  const fitKey = leaf ? `${leaf.panel.w}x${leaf.panel.h}:${leaf.font}:${page}:${name ?? ""}:${end ? `${chosen?.length ?? 0}${live ? 1 : 0}${readAloud?.read ? 1 : 0}` : ""}` : "";
  const [fitted, setFitted] = useState({ key: fitKey, size: start });
  if (fitted.key !== fitKey) setFitted({ key: fitKey, size: start });
  const size = fitted.size;
  const boxRef = useRef<HTMLDivElement>(null);
  const blockRef = useRef<HTMLDivElement>(null);
  // Still too long at the smallest size: the words scroll. The glow then stays outside the
  // scrolling box (a scrolling box would clip it), behind the whole of the words' area.
  const [scrolls, setScrolls] = useState(false);
  useLayoutEffect(() => {
    const el = boxRef.current;
    const block = blockRef.current;
    if (!leaf || !el || !block || fitted.key !== fitKey) return;
    const cs = getComputedStyle(el);
    const room = el.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - 0.8 * size;
    const over = block.offsetHeight > room + 1;
    if (over && fitted.size > floor) {
      setFitted({ key: fitKey, size: Math.max(floor, Math.floor(fitted.size * 0.92 * 10) / 10) });
      return;
    }
    setScrolls(over);
  }, [leaf, fitKey, fitted, size, floor]);

  const body = end ? (
    <EndText
      storyId={story.id}
      lang={lang}
      interactive={live}
      onAgain={onAgain}
      starLanded={starLanded}
      finds={finds}
      readAloud={readAloud}
      name={name}
      chosen={chosen}
      canTryOther={canTryOther}
      classroom={classroom}
      sky={sky}
      wide={Boolean(leaf?.short)}
    />
  ) : plate ? (
    <BookplateText name={name ?? ""} lang={lang} sky={sky} />
  ) : (
    <>
      <PageHeader story={story} num={pos + 1} of={count} lang={lang} sky={sky} />
      <div className="grid flex-1 content-start">
        {LANGS.map((l) => {
          const on = l === lang;
          const lead = sky ? (l === "am" ? "leading-[1.7]" : "leading-[1.5]") : "leading-[1.55]";
          if (!on) {
            // The other language waits underneath as plain text (light to mount), spaced like
            // the word buttons and in the same face, so it takes the same room: the page never
            // changes height.
            return (
              <p
                key={`${l}-${gen[l]}`}
                aria-hidden
                className={`lali-lang-layer pointer-events-none -translate-y-[0.2em] pl-[3px] opacity-0 [grid-area:1/1] [word-spacing:6px] ${lead} ${textFont(l, sky)}`}
              >
                {fillName(story.pages[page][l], name, l)}
              </p>
            );
          }
          const ws = words;
          const mode: WordMode = !opened && !reduce ? "hidden" : gen[l] > 0 ? "swap" : "arrive";
          return (
            <p key={`${l}-${gen[l]}`} aria-live={live ? "polite" : undefined} className={`lali-lang-layer [grid-area:1/1] ${lead} ${textFont(l, sky)}`}>
              {ws.map((w, i) => {
                const anim: CSSProperties | undefined =
                  mode === "hidden"
                    ? { opacity: 0 }
                    : mode === "arrive"
                      ? { animationDelay: `${Math.round(120 + Math.min(i * 45, (1300 * i) / Math.max(1, ws.length)))}ms` }
                      : { animationDelay: `${Math.min(i * 16, 420)}ms` };
                const cls = mode === "arrive" ? "lali-word-in" : mode === "swap" ? "lali-word-swap" : "";
                const said = mic.heard.has(i) || (mic.playIndex >= 0 && i <= mic.playIndex);
                const tryIt = mic.missed.indexOf(i);
                // On the sky the word being read gets a gold highlighter mark, words already read a
                // calmer colour, and names their own colour (.lali-sky in globals.css).
                const wordCls = sky
                  ? `${i === popped ? "animate-[pop_.45s_cubic-bezier(.3,2,.5,1)]" : ""}`
                  : `hover:bg-[#F3E8C6] ${i === active ? "-translate-y-[0.18em] scale-110 text-[#7A3E00]" : i < active ? "text-blue" : ""} ${
                      i === popped ? "animate-[pop_.45s_cubic-bezier(.3,2,.5,1)] text-coral" : ""
                    }`;
                return (
                  <span key={`${i}-${w}`}>
                    <span className={`inline-block ${cls}`} style={anim}>
                      <button
                        type="button"
                        tabIndex={live ? 0 : -1}
                        data-on={i === active ? "" : undefined}
                        data-read={sky && active >= 0 && i < active ? "" : undefined}
                        data-tone={tones[i]}
                        data-heard={said ? "" : undefined}
                        data-try={tryIt === 0 ? dict[l].mic.tryThis : tryIt > 0 ? "" : undefined}
                        onClick={() => {
                          if (!live) return;
                          setPopped(i);
                          speakWord(w, i);
                        }}
                        className={`lali-word inline-block rounded-lg px-[3px] transition-[transform,color,background-color] duration-200 ${wordCls} ${said ? "mic-heard" : ""} ${
                          i === mic.playIndex ? "-translate-y-[0.14em] scale-110" : ""
                        } ${tryIt >= 0 ? "mic-try" : ""}`}
                        onAnimationEnd={() => setPopped(-1)}
                      >
                        {w}
                      </button>
                    </span>{" "}
                  </span>
                );
              })}
            </p>
          );
        })}
      </div>
      {mic.phase !== "idle" ? (
        <div className={`pb-1 ${sky ? "lali-sky-card" : ""}`}>
          <MicPanel mic={mic} lang={lang} live={live} />
        </div>
      ) : (
        <div className={`relative flex flex-wrap items-center justify-center gap-2 pb-1 ${sky ? "lali-sky-buttons" : ""}`}>
          {silent && reading && lang === "am" && (
            <p className={`lali-fade absolute inset-x-0 bottom-full mb-2 text-center text-[0.65em] font-ethiopic ${sky ? "font-bold" : "text-[#7A6A45]"}`}>{READER.am.silent}</p>
          )}
          {familyUrl && voice && (
            // Family voices come first; "Read to me" stays right beside it.
            <span className="inline-flex items-center gap-1">
              <button
                type="button"
                tabIndex={live ? 0 : -1}
                data-read-family={voice.name}
                className="btn !bg-berry !text-base !text-white ![--edge:#A12456] shadow-[0_6px_0_#A12456]"
                onClick={family.reading ? stop : readFamily}
              >
                <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden>
                  {family.reading ? (
                    <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />
                  ) : (
                    <path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.1 0 3.6 1.2 5.3 3 1.7-1.8 3.2-3 5.3-3 3.7 0 5.8 3.9 4.3 7.3C19.5 16.4 12 21 12 21z" fill="currentColor" />
                  )}
                </svg>
                <Swap lang={lang}>{(l) => (family.reading ? READER[l].stop : dict[l].voices.readBy(voice.name))}</Swap>
              </button>
              {voiceCount > 1 && onNextVoice && (
                <button
                  type="button"
                  tabIndex={live ? 0 : -1}
                  aria-label="Another family voice"
                  onClick={() => {
                    stop();
                    onNextVoice();
                  }}
                  className="grid h-9 w-9 place-items-center rounded-full bg-white text-berry shadow-[0_3px_0_rgba(27,42,78,.15)]"
                >
                  ⇄
                </button>
              )}
            </span>
          )}
          <button type="button" tabIndex={live ? 0 : -1} className={`btn !text-base ${familyUrl ? "btn-plain" : "btn-primary"}`} onClick={own.reading ? stop : readOwn} data-read-own="">
            <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden>
              {own.reading ? (
                <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />
              ) : (
                <path d="M4 9v6h4l5 4V5L8 9H4zm12.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4z" fill="currentColor" />
              )}
            </svg>
            <Swap lang={lang}>{(l) => (own.reading ? READER[l].stop : READER[l].readToMe)}</Swap>
          </button>
          <MicButton
            lang={lang}
            live={live}
            onClick={() => {
              stop();
              void mic.begin();
            }}
          />
          {clip?.narrator && (
            <p className={`w-full text-center text-[0.62em] font-bold ${sky ? "" : "text-[#7A6A45]"}`} data-narrator={clip.narrator}>
              {dict[lang].narration.credit(clip.narrator)}
            </p>
          )}
        </div>
      )}
      {choice && <ChoicePrompt story={story} page={page} lang={lang} picked={choice.picked} compact={leaf?.short} />}
    </>
  );

  if (leaf && look) {
    // On the sky: no card. The words sit a little above the middle of the sky they have, over
    // a soft glow of the sky's own colour; a long page takes all of it.
    const sp = skyProps(look);
    const side = leaf.kind === "side";
    const pad = leaf.mode === "portrait" ? (side ? "px-[1em] pt-[0.8em] lali-panel-portrait-pad" : "px-[1.1em]") : side ? "px-[0.6em]" : "";
    return (
      <div className={`relative h-full w-full ${sp.className}`} style={{ ...sp.style, fontSize: size }}>
        {/* Scrolling (too long even at the smallest size): the glow stays outside the scrolling
            box, behind all of it, since a scrolling box would clip it. */}
        {scrolls && <SkyGlow />}
        <div
          ref={boxRef}
          className={`relative flex h-full w-full flex-col ${scrolls ? "overflow-y-auto overscroll-contain [scrollbar-width:none]" : ""} ${pad}`}
          data-words-panel={leaf.mode}
          data-words-kind={leaf.kind}
          data-words-font={size.toFixed(1)}
          data-sky={look.dark ? "dark" : "light"}
          data-words-scroll={scrolls ? "" : undefined}
        >
          <div className="min-h-[0.4em] flex-[1_1_0]" aria-hidden />
          <div ref={blockRef} className="relative w-full shrink-0">
            {!scrolls && <SkyGlow />}
            <div className={`relative flex flex-col ${end || plate ? "" : "gap-[0.45em]"}`}>{body}</div>
          </div>
          <div className="min-h-[0.4em] flex-[1.6_1_0]" aria-hidden />
        </div>
      </div>
    );
  }

  return (
    <div
      className={`relative h-full w-full overflow-hidden bg-paper text-paper-ink ${shadow === "left" ? "shadow-[inset_26px_0_30px_-24px_rgba(0,0,0,.4)]" : ""}`}
      style={{ fontSize }}
    >
      {/* soft paper grain */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(120%_90%_at_70%_20%,transparent_55%,rgba(180,150,90,.12))]" />
      <div className="relative flex h-full flex-col gap-[0.7em] overflow-y-auto overscroll-contain p-[1.1em] sm:p-[1.3em]">{body}</div>
    </div>
  );
}

/** After the celebration: a calm card for the parent, with things to talk about and try. */
function GrownUpsCard({ story, lang, onAgain, onClose, classroom }: { story: Story; lang: Lang; onAgain: () => void; onClose: () => void; classroom?: { shelfHref: string } | null }) {
  const g = story.grownUps!;
  return (
    <div className="absolute inset-0 z-[60] grid place-items-center px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-[72px] sm:px-6 sm:pb-6">
      <div className="lali-fade absolute inset-0 bg-[#0B1030]/55" onClick={onClose} aria-hidden />
      <section
        role="dialog"
        aria-label={READER[lang].forGrownUps}
        data-grown-ups=""
        className="lali-card-in relative max-h-full w-full max-w-lg overflow-y-auto rounded-[28px] bg-[#FFFBF0] p-5 text-ink shadow-[0_24px_60px_-20px_rgba(0,0,0,.55)] sm:p-7"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label={READER[lang].backToBook}
          className="absolute right-3 top-3 grid h-10 w-10 place-items-center rounded-full text-muted transition hover:bg-black/5 hover:text-ink"
        >
          {Icon.close}
        </button>
        <Swap lang={lang} block>
          {(l) => (
            <div className={`pr-8 text-left ${l === "am" ? "font-ethiopic" : ""}`}>
              <p className="text-sm font-bold uppercase tracking-[0.12em] text-teal">{READER[l].forGrownUps}</p>
              <p className="mt-1 text-[0.95rem] text-muted">{READER[l].grownUpsNote}</p>
              <h3 className={`mt-4 text-lg font-black ${l === "am" ? "" : "font-display"}`}>{READER[l].talkAbout}</h3>
              <ol className="mt-2 space-y-2.5">
                {g.talkAbout[l].map((q, i) => (
                  <li key={i} className="flex gap-3 leading-snug">
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-sky-soft text-sm font-black text-blue">{i + 1}</span>
                    <span className="pt-0.5">{q}</span>
                  </li>
                ))}
              </ol>
              <h3 className={`mt-5 text-lg font-black ${l === "am" ? "" : "font-display"}`}>{READER[l].tryThis}</h3>
              <p className="mt-2 rounded-2xl bg-gold/15 p-3.5 leading-snug">{g.activity[l]}</p>
            </div>
          )}
        </Swap>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <button type="button" className="btn btn-plain" onClick={onAgain}>
            <Swap lang={lang}>{(l) => READER[l].readAgain}</Swap>
          </button>
          <MoreStoriesLink lang={lang} href={classroom?.shelfHref} />
          {!classroom && <ActivitiesLink lang={lang} storyId={story.id} />}
        </div>
      </section>
    </div>
  );
}

/* ---------- sizing ---------- */

function useSize(ref: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const r = e.contentRect;
      setSize((s) => (Math.abs(s.w - r.width) < 1 && Math.abs(s.h - r.height) < 1 ? s : { w: r.width, h: r.height }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/** The screen's safe-area insets (notch, home bar), read from a probe padded with env(). */
function useInsets(ref: RefObject<HTMLElement | null>, key: string): Insets {
  const [ins, setIns] = useState<Insets>(NO_INSET);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const cs = getComputedStyle(el);
    const v = { t: parseFloat(cs.paddingTop) || 0, r: parseFloat(cs.paddingRight) || 0, b: parseFloat(cs.paddingBottom) || 0, l: parseFloat(cs.paddingLeft) || 0 };
    setIns((s) => (s.t === v.t && s.r === v.r && s.b === v.b && s.l === v.l ? s : v));
  }, [ref, key]);
  return ins;
}

const subscribeFullscreen = (cb: () => void) => {
  document.addEventListener("fullscreenchange", cb);
  return () => document.removeEventListener("fullscreenchange", cb);
};

/* ---------- the book ---------- */

/** A page turn in progress: the leaf `leaf` is turning over (0 = flat on the right, 1 = landed on the left). */
type Turn = { leaf: number; cornerY: number; from: number };

type Drag = {
  id: number;
  x0: number;
  y0: number;
  started: boolean;
  forward: boolean;
  lastX: number;
  lastT: number;
  vx: number;
};

/**
 * A story as a real book. On wide screens it opens as a two-page spread; on phones it is
 * one page at a time. Pages curl over as they turn: drag a corner (or swipe), press the
 * arrows, or use the arrow keys. Without `compact` it takes over the whole screen and
 * starts with the cover opening.
 *
 * Inside: a soundscape for each scene, pictures with depth that follow the mouse or the
 * phone's tilt, characters that react to taps, words that arrive and light up, and a
 * celebration at the end followed by a card for grown-ups.
 */
/** The book. `backHref`: where closing it goes (a learning package's path) instead of the shelf. */
export function StoryBook({ backHref, ...props }: Parameters<typeof Book>[0] & { backHref?: string }) {
  if (!backHref) return <Book {...props} />;
  return (
    <BackHref.Provider value={backHref}>
      <Book {...props} />
    </BackHref.Provider>
  );
}

function Book({
  story,
  compact = false,
  onFinish,
  childName,
  classroom = null,
}: {
  story: Story;
  compact?: boolean;
  /** Called once when the child reaches The End; the site records it for the signed-in child. */
  onFinish?: (storyId: string) => void;
  /** The reading child's first name for `{name}`, when the page already knows it (else the reader asks). */
  childName?: string | null;
  /** On a classroom tablet: the shelf to go back to; no sticker book, voices or printables. */
  classroom?: { shelfHref: string } | null;
}) {
  const pagesInBook = story.pages.length;
  const backHref = useContext(BackHref);
  const shelfHref = classroom?.shelfHref ?? backHref ?? "/stories";
  const immersive = !compact;
  const router = useRouter();
  const reduce = useMedia("(prefers-reduced-motion: reduce)");
  const muted = usePageSoundMuted();
  const [page, setPage] = useState(0);
  // Books open in the language this child last chose here, else the website's language.
  const siteLang = useLang();
  const storedLang = useBookLang();
  const [chosenLang, setChosenLang] = useState<Lang | null>(null);
  const lang: Lang = chosenLang ?? storedLang ?? siteLang;
  const setLang = useCallback((l: Lang) => {
    setChosenLang(l);
    rememberBookLang(l);
  }, []);
  const [turn, setTurn] = useState<Turn | null>(null);
  const [pageRead, setPageRead] = useState(false);
  const [cover, setCover] = useState<"closed" | "opening" | "open">(immersive ? "closed" : "open");
  const [starLanded, setStarLanded] = useState(false);
  const [cardOpen, setCardOpen] = useState(false);

  /* ----- the child's name, the bookplate and story choices ----- */
  const readerInfo = useReaderInfo();
  const name = cleanName(childName ?? readerInfo?.childName ?? null);
  const named = useMemo(() => withName(story, name), [story, name]);
  const [picks, setPicks] = useState<Record<number, number>>({});
  const [tried, setTried] = useState<Set<string>>(() => new Set());
  const path = useMemo(() => storyPath(story, picks), [story, picks]);
  // The bookplate comes before page 1 once the reader knows whose book it is. If the name arrives
  // after the child has turned a page, the page they are on stays in front of them.
  const wantPlate = immersive && Boolean(name);
  const [plate, setPlate] = useState(wantPlate);
  if (wantPlate !== plate && !turn) {
    setPlate(wantPlate);
    if (page > 0) setPage(page + (wantPlate ? 1 : -1));
  }
  const seq = useMemo(() => (plate ? [PLATE, ...path.seq] : path.seq), [plate, path.seq]);
  const total = seq.length; // position `total` is The End
  /** The story page at a position on this read's path (`pagesInBook` for The End). */
  const at = useCallback((pos: number) => (pos >= 0 && pos < seq.length ? seq[pos] : pagesInBook), [seq, pagesInBook]);
  const plateShift = plate ? 1 : 0;
  const openAt = path.open < 0 ? -1 : path.open + plateShift;
  const choiceAt = useMemo(() => new Set(seq.flatMap((p, i) => (p >= 0 && story.pages[p]?.choices?.options.length ? [i] : []))), [seq, story.pages]);
  /** The page at this position waits for a choice before the book can go on. */
  const waiting = useCallback(
    (pos: number) => {
      const p = pos >= 0 && pos < seq.length ? seq[pos] : -1;
      return p >= 0 && Boolean(story.pages[p]?.choices?.options.length) && picks[p] === undefined;
    },
    [seq, story.pages, picks],
  );
  const chosen = path.seq.flatMap((p) => {
    const o = picks[p] !== undefined ? story.pages[p]?.choices?.options[picks[p]] : undefined;
    return o ? [o.label] : [];
  });
  const canTryOther = path.seq.some((p) => story.pages[p]?.choices?.options.some((_, i) => !tried.has(`${p}:${i}`)) ?? false);

  /* ----- Find Lali, stickers and family voices ----- */
  const hints = useFindHints();
  const [found, setFound] = useState<Set<number>>(() => new Set());
  const [foundBump, setFoundBump] = useState(0);
  const [reward, setReward] = useState<RewardSticker[] | null>(null);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [voices, reloadVoices] = useFamilyVoices(story.id);
  const [voiceIndex, setVoiceIndex] = useState(0);
  const voice = voices.voices.length ? voices.voices[voiceIndex % voices.voices.length] : null;
  // Voice-actor narration, the grown-up's microphone choice, and pages read aloud this time.
  const clipFor = useNarration(story);
  const micListen = useMicListen();
  const micThreshold = readThreshold(readerInfo?.ageBand ?? (story.ageBands[0] === "3-5" ? "3-5" : null));
  const [readAloud, setReadAloud] = useState<Set<number>>(() => new Set());
  const onReadAloud = useCallback(
    (p: number, how: "listened" | "recorded") => {
      setReadAloud((r) => (r.has(p) ? r : new Set(r).add(p)));
      recordRead(story.id, p, lang, how);
      playTapSound("chime");
      confetti(0.5);
    },
    [story.id, lang],
  );
  // Stickers earned before this read, so the ending knows which ones are new.
  const earnedBefore = useRef<Set<string> | null>(null);
  const pageCount = useCallback((id: string) => (id === story.id ? pagesInBook : undefined), [story.id, pagesInBook]);
  useEffect(() => {
    let alive = true;
    syncStickers().then(() => {
      if (alive && !earnedBefore.current) earnedBefore.current = earnedStickers(currentBasis(), pageCount);
    });
    return () => {
      alive = false;
    };
  }, [pageCount]);
  const onFind = useCallback(
    (p: number) => {
      setFound((f) => (f.has(p) ? f : new Set(f).add(p)));
      setFoundBump((b) => b + 1);
      recordFind(story.id, p);
    },
    [story.id],
  );
  const finder: Finder = { found, hints, onFind, bump: foundBump, lang, total: path.seq.length, count: path.seq.filter((p) => found.has(p)).length };
  const wide = useMedia("(min-width: 768px)");
  const fullscreen = useSyncExternalStore(subscribeFullscreen, () => Boolean(document.fullscreenElement), () => false);
  const canFullscreen = useSyncExternalStore(subscribeFullscreen, () => Boolean(document.fullscreenEnabled), () => false);

  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const bookRef = useRef<HTMLDivElement>(null);
  const flyRef = useRef<HTMLDivElement>(null);
  const sweepRef = useRef<HTMLDivElement>(null);
  const sparkRefs = useRef<(HTMLDivElement | null)[]>([]);
  const sparkAt = useRef({ i: 0, t: 0 });
  const size = useSize(stageRef);
  const insetRef = useRef<HTMLDivElement>(null);
  const insets = useInsets(insetRef, `${size.w}x${size.h}`);

  // Page size in pixels. The full-screen book is one page as big as the screen, turned like a
  // page of a picture book; the small book on the home page is a spread (wide) or a card.
  const spread = !immersive && wide;
  const spreadW = Math.max(150, Math.min((size.w - 24) / 2, 640));
  const cardW = Math.max(220, Math.min(size.w, 560));
  const [W, H] = size.w <= 0 ? [0, 0] : immersive ? [size.w, size.h] : spread ? [spreadW, spreadW / PAGE_ASPECT] : [cardW, cardW * 1.62];
  // A drawn page's words go on its sky; the bookplate, The End and uploaded pictures keep their own side.
  const leaf = immersive && W > 0 ? leafLayout(W, H, insets, "sky") : null;
  const sideLeaf = immersive && W > 0 ? leafLayout(W, H, insets, "side") : null;
  const portrait = leaf?.mode === "portrait";
  const short = leaf?.short ?? false;
  const narrow = portrait && W < 440;
  const artH = spread ? H : Math.min(W * 0.86, H * 0.52);
  const fontSize = leaf ? leaf.minFont : spread ? Math.max(15, Math.min(30, W * 0.047)) : Math.max(16, Math.min(22, W * 0.058));
  // Where Lali may hide and where her counter sits: clear of the buttons around the screen's edge.
  const bleedFor = (l: LeafLayout): Bleed => {
    const top = (l.short ? 58 : 70) + insets.t;
    // Landscape: the buttons along the top sit right of the picture's free part, and the arrows
    // and dots along its bottom. Upright, the buttons run all along the top.
    const landscape = l.mode === "landscape";
    const bottom = landscape ? (l.short ? 76 : 92) + insets.b : 0;
    const r = l.region;
    // On the sky, Lali hides below the words (never under them), and her counter waits at the
    // bottom left of that free part, out of the words' way.
    const y = l.kind === "sky" ? Math.max(r.y, l.panel.y + l.panel.h) : landscape ? r.y : Math.max(r.y, top);
    const h = Math.max(40, r.y + r.h - y - bottom);
    return {
      w: W,
      h: H,
      layout: l,
      overlay: { x: r.x, y, w: r.w, h },
      counter: l.kind === "sky" ? { x: 4 + insets.l, y: y + h - 40 } : { x: 4 + insets.l, y: top - 4 },
    };
  };
  const bleed = leaf ? bleedFor(leaf) : undefined;
  const sideBleed = sideLeaf ? bleedFor(sideLeaf) : undefined;
  // The End's words need more room than a page's: upright, its picture gives some up; on a phone
  // held sideways they spread wide, in two columns.
  const endLeaf = sideLeaf && (portrait || short) ? leafLayout(W, H, insets, "side", "roomy") : sideLeaf;
  const endBleed = endLeaf ? bleedFor(endLeaf) : undefined;
  // A page with choices on a phone held sideways: the words leave a row for the choices.
  const choiceLeaf = leaf && short ? leafLayout(W, H, insets, "sky", "choice") : leaf;
  const choiceBleed = choiceLeaf ? bleedFor(choiceLeaf) : undefined;

  /* ----- the curl, applied straight to the DOM every frame ----- */
  const dims = useRef({ W: 0, H: 0, spread: true, full: false });
  useLayoutEffect(() => {
    dims.current = { W, H, spread, full: immersive };
  }, [W, H, spread, immersive]);
  const frontRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLDivElement>(null);
  const underRef = useRef<HTMLDivElement>(null);
  const shadowRef = useRef<SVGPolygonElement>(null);
  const shadeRef = useRef<SVGPolygonElement>(null);
  const shadowGrad = useRef<SVGLinearGradientElement>(null);
  const shadeGrad = useRef<SVGLinearGradientElement>(null);
  const pRef = useRef<Pt>({ x: 0, y: 0 });
  const turnRef = useRef<Turn | null>(null);
  const anim = useRef<AnimationPlaybackControls | null>(null);
  const pending = useRef<{ target: 0 | 1; strength: number } | null>(null);
  const drag = useRef<Drag | null>(null);
  const suppressClick = useRef(false);

  /** A few sparkles fly off the fold of the turning page (transforms and opacity only). */
  const sparkle = useCallback((c: ReturnType<typeof computeCurl>) => {
    const now = performance.now();
    if (now - sparkAt.current.t < 55 || c.t < 0.04 || c.t > 0.96 || c.lifted.length < 3) return;
    sparkAt.current.t = now;
    const edge = c.lifted.filter((v) => Math.abs((v.x - c.M.x) * c.n.x + (v.y - c.M.y) * c.n.y) < 1);
    if (edge.length < 2) return;
    const a = edge[0];
    const b = edge[edge.length - 1];
    const k = Math.random();
    const ox = dims.current.spread ? dims.current.W : 0;
    const x = a.x + (b.x - a.x) * k + ox;
    const y = a.y + (b.y - a.y) * k;
    const el = sparkRefs.current[sparkAt.current.i++ % SPARKS];
    if (!el) return;
    const dist = 26 + Math.random() * 44;
    const dx = -c.n.x * dist + (Math.random() - 0.5) * 18;
    const dy = -c.n.y * dist - 12 - Math.random() * 22;
    const s = 0.6 + Math.random() * 0.9;
    el.animate(
      [
        { transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${(s * 0.4).toFixed(2)}) rotate(0deg)`, opacity: 0 },
        { transform: `translate(${(x + dx * 0.3).toFixed(1)}px, ${(y + dy * 0.3).toFixed(1)}px) scale(${s.toFixed(2)}) rotate(45deg)`, opacity: 1, offset: 0.25 },
        { transform: `translate(${(x + dx).toFixed(1)}px, ${(y + dy).toFixed(1)}px) scale(${(s * 0.3).toFixed(2)}) rotate(120deg)`, opacity: 0 },
      ],
      { duration: 700 + Math.random() * 350, easing: "cubic-bezier(.2,.6,.3,1)" },
    );
  }, []);

  /** A soft band of light sweeps over newly arrived pages. */
  const sweep = useCallback(() => {
    sweepRef.current?.animate(
      [
        { transform: "translateX(-120%) skewX(-14deg)", opacity: 0 },
        { transform: "translateX(40%) skewX(-14deg)", opacity: 1, offset: 0.3 },
        { transform: "translateX(290%) skewX(-14deg)", opacity: 0 },
      ],
      { duration: 1000, easing: "cubic-bezier(.3,.1,.3,1)" },
    );
  }, []);

  const applyCurl = useCallback(
    (P: Pt) => {
      const t = turnRef.current;
      const { W: w, H: h } = dims.current;
      if (!t || !w) return;
      pRef.current = P;
      const c = computeCurl(constrain(P, w, h, t.cornerY), w, h, t.cornerY);
      const front = frontRef.current;
      const back = backRef.current;
      const under = underRef.current;
      if (front) front.style.clipPath = polygon(c.front);
      if (back) {
        back.style.visibility = c.lifted.length > 2 ? "visible" : "hidden";
        back.style.transform = backTransform(c, w);
        back.style.clipPath = backClip(c, w);
      }
      if (under) {
        under.style.opacity = String(0.5 + 0.5 * Math.min(1, c.t * 1.6));
        // (A full-screen page stays put: sliding it would open a gap at the screen's edge.)
        if (!dims.current.full) under.style.transform = `translateX(${((1 - c.t) * 18).toFixed(1)}px)`;
      }
      // Light and shade: a shadow on the page underneath, and a curved highlight on the flap.
      const fade = Math.min(1, (1 - c.t) * 5, c.depth / 30);
      const reach = Math.min(c.depth, w * 0.45) + 1;
      const toSvg = (p: Pt) => ({ x: p.x + w, y: p.y });
      const m = toSvg(c.M);
      if (shadowRef.current && shadowGrad.current) {
        shadowRef.current.setAttribute("points", points(c.lifted, w));
        shadowRef.current.style.opacity = String(fade);
        const g = shadowGrad.current;
        g.setAttribute("x1", String(m.x));
        g.setAttribute("y1", String(m.y));
        g.setAttribute("x2", String(m.x + c.n.x * reach * 0.8));
        g.setAttribute("y2", String(m.y + c.n.y * reach * 0.8));
      }
      if (shadeRef.current && shadeGrad.current) {
        shadeRef.current.setAttribute("points", points(c.flap, w));
        shadeRef.current.style.opacity = String(fade);
        const g = shadeGrad.current;
        g.setAttribute("x1", String(m.x));
        g.setAttribute("y1", String(m.y));
        g.setAttribute("x2", String(m.x - c.n.x * reach));
        g.setAttribute("y2", String(m.y - c.n.y * reach));
      }
      sparkle(c);
    },
    [sparkle],
  );

  const clearCurl = useCallback(() => {
    for (const el of [frontRef.current, backRef.current, underRef.current]) {
      if (!el) continue;
      el.style.clipPath = "";
      el.style.transform = "";
      el.style.opacity = "";
      el.style.visibility = "";
    }
  }, []);

  const finishTurn = useCallback(
    (target: 0 | 1) => {
      const t = turnRef.current;
      if (!t) return;
      clearCurl();
      turnRef.current = null;
      anim.current = null;
      const landed = target === 1 ? t.leaf + 1 : t.leaf;
      setTurn(null);
      setPage(landed);
      // The page lands with a little bounce, and light sweeps over it.
      if (landed !== t.from) {
        // (A full-screen page has no edge to bounce: a bounce would open a gap at the screen's edge.)
        if (!immersive) bookRef.current?.animate(
          [
            { transform: "translateY(0)" },
            { transform: "translateY(3px) scale(0.997, 1.003)" },
            { transform: "translateY(-1px)" },
            { transform: "translateY(0)" },
          ],
          { duration: 420, easing: "ease-out" },
        );
        sweep();
      }
    },
    [clearCurl, sweep, immersive],
  );

  /** Move the corner from wherever it is to flat (0) or turned (1). */
  const runTo = useCallback(
    (target: 0 | 1) => {
      const t = turnRef.current;
      const { W: w, H: h } = dims.current;
      if (!t) return;
      const from = { ...pRef.current };
      const to = cornerPath(target, w, h, t.cornerY);
      const startU = Math.min(1, Math.max(0, (w - from.x) / (2 * w)));
      const distance = Math.abs(target - startU);
      anim.current?.stop();
      anim.current = animate(0, 1, {
        duration: Math.max(0.25, (TURN_MS / 1000) * distance),
        ease: [0.4, 0.05, 0.25, 1],
        onUpdate: (v) => {
          const u = startU + (target - startU) * v;
          const path = cornerPath(u, w, h, t.cornerY);
          // Blend from the finger's spot onto the natural arc of a turning page.
          const k = Math.min(1, v * 1.6);
          applyCurl({ x: from.x + (to.x - from.x) * v * (1 - k) + (path.x - from.x) * k, y: from.y + (path.y - from.y) * k });
        },
        onComplete: () => finishTurn(target),
      });
    },
    [applyCurl, finishTurn],
  );

  /** Start turning a leaf. `at` 0 starts it flat on the right, 1 starts it landed on the left. */
  const beginTurn = useCallback((leaf: number, cornerY: number, at: 0 | 1, then?: { target: 0 | 1; strength: number }) => {
    const { W: w, H: h } = dims.current;
    const tr = { leaf, cornerY, from: at === 0 ? leaf : leaf + 1 };
    turnRef.current = tr;
    pRef.current = cornerPath(at, w, h, cornerY);
    pending.current = then ?? null;
    setTurn(tr);
  }, []);

  // After the turning pages mount: place them, then start any pending animation.
  useLayoutEffect(() => {
    if (!turn) return;
    applyCurl(pRef.current);
    const p = pending.current;
    if (p) {
      pending.current = null;
      runTo(p.target);
    }
  }, [turn, applyCurl, runTo]);

  const busy = turn !== null || cover !== "open";

  /** Leaving the end page puts the celebration away. */
  const leave = useCallback(() => {
    setPageRead(false);
    setStarLanded(false);
    setCardOpen(false);
    setReward(null);
  }, []);

  const go = useCallback(
    (to: number) => {
      if (busy || to < 0 || to > total || to === page || !W) return;
      // A page with choices waits until the child picks a way.
      if (to > page && waiting(page)) return;
      leave();
      if (reduce || Math.abs(to - page) !== 1) {
        setPage(to);
        return;
      }
      playPageTurn(0.9);
      if (to > page) beginTurn(page, H, 0, { target: 1, strength: 1 });
      else beginTurn(to, H, 1, { target: 0, strength: 1 });
    },
    [busy, total, page, W, H, reduce, beginTurn, leave, waiting],
  );

  // Picking a way turns the page by itself, a moment later, to the page the choice leads to.
  const [advance, setAdvance] = useState(0);
  const choose = useCallback((p: number, option: number) => {
    setPicks((k) => ({ ...k, [p]: option }));
    setTried((t) => new Set(t).add(`${p}:${option}`));
    playTapSound("chime");
    setAdvance((a) => a + 1);
  }, []);
  useEffect(() => {
    if (!advance) return;
    const id = setTimeout(() => go(page + 1), reduce ? 80 : 650);
    return () => clearTimeout(id);
    // Only when a choice is made.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [advance]);

  /* ----- the cover: it swings open in 3D while the book slides to the middle ----- */
  const rot = useMotionValue(immersive ? 0 : -180);
  const coverFade = useMotionValue(1);
  const shift = useMotionValue(0);
  const leftShown = useTransform(rot, [-172, -180], [0, 1]);
  useLayoutEffect(() => {
    if (cover === "closed") shift.set(spread ? -W / 2 : 0);
  }, [cover, spread, W, shift]);
  useEffect(() => {
    if (cover !== "opening") return;
    let alive = true;
    const ease = [0.55, 0.05, 0.25, 1] as const;
    const a = animate(rot, -180, { duration: 1.5, ease });
    const b = animate(shift, 0, { duration: 1.5, ease });
    a.then(() => {
      if (!alive) return;
      sweep();
      animate(coverFade, 0, { duration: 0.35 }).then(() => alive && setCover("open"));
    });
    return () => {
      alive = false;
      a.stop();
      b.stop();
    };
  }, [cover, rot, shift, coverFade, sweep]);

  const openCover = useCallback(() => {
    if (cover !== "closed") return;
    if (reduce) {
      rot.set(-180);
      shift.set(0);
      setCover("open");
      return;
    }
    playPageTurn(0.6);
    setCover("opening");
  }, [cover, reduce, rot, shift]);

  // The cover opens by itself after a moment.
  useEffect(() => {
    if (cover !== "closed" || !W) return;
    const id = setTimeout(openCover, reduce ? 0 : 1100);
    return () => clearTimeout(id);
  }, [cover, W, openCover, reduce]);

  /* ----- the ending: a star flies to the counter, confetti, then the grown-ups card ----- */
  const atEnd = page === total && cover === "open";
  const flyStar = useCallback(
    (done: () => void) => {
      const from = bookRef.current?.querySelector("[data-end-star]")?.getBoundingClientRect();
      const to = rootRef.current?.querySelector("[data-star-counter] svg")?.getBoundingClientRect();
      const el = flyRef.current;
      if (reduce || !from || !to || !el || from.width === 0) {
        done();
        return;
      }
      const sx = from.left + from.width / 2 - 24;
      const sy = from.top + from.height / 2 - 24;
      const ex = to.left + to.width / 2 - 24;
      const ey = to.top + to.height / 2 - 24;
      const mx = (sx + ex) / 2;
      const my = Math.min(sy, ey) - Math.max(60, Math.abs(ex - sx) * 0.2);
      const s0 = from.width / 48;
      const s1 = to.width / 48;
      const at = (x: number, y: number, s: number, r: number) => `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${s.toFixed(3)}) rotate(${r}deg)`;
      el.animate(
        [
          { transform: at(sx, sy, s0, 0), opacity: 0 },
          { transform: at(sx, sy - 10, s0 * 1.15, -10), opacity: 1, offset: 0.14 },
          { transform: at(mx, my, Math.max(s0, s1) * 1.1, 200), opacity: 1, offset: 0.55 },
          { transform: at(ex, ey, s1, 360), opacity: 1, offset: 0.94 },
          { transform: at(ex, ey, s1, 360), opacity: 0 },
        ],
        { duration: 1300, easing: "cubic-bezier(.45,0,.3,1)" },
      ).onfinish = done;
    },
    [reduce],
  );

  useEffect(() => {
    if (!atEnd) return;
    finishStory(story.id);
    onFinish?.(story.id);
    // The stickers this read earned: the story's own, its golden one, milestones.
    const before = earnedBefore.current ?? earnedStickers(currentBasis(), pageCount);
    recordFinish(story.id);
    const after = earnedStickers(currentBasis(), pageCount);
    earnedBefore.current = after;
    const fresh = [...after].filter((id) => !before.has(id)).map((id) => rewardSticker(id, story));
    const timers: ReturnType<typeof setTimeout>[] = [];
    const landed = () => {
      setStarLanded(true);
      playTapSound("chime");
      confetti(0.4);
      rootRef.current
        ?.querySelector("[data-star-counter]")
        ?.animate([{ transform: "scale(1)" }, { transform: "scale(1.4)" }, { transform: "scale(1)" }], { duration: 520, easing: "cubic-bezier(.3,1.6,.5,1)" });
      // New stickers fly into the sticker book first; the grown-ups card comes after them.
      if (fresh.length) timers.push(setTimeout(() => setReward(fresh), reduce ? 300 : 900));
      else if (immersive && story.grownUps) timers.push(setTimeout(() => setCardOpen(true), reduce ? 1200 : 2600));
    };
    timers.push(setTimeout(() => flyStar(landed), reduce ? 0 : 700));
    return () => timers.forEach(clearTimeout);
    // Only when arriving at the end.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [atEnd]);

  /* ----- the buttons around the full-screen book fade away while the child reads ----- */
  const [idle, setIdle] = useState(false);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Start the countdown to fading. */
  const arm = useCallback(() => {
    if (idleTimer.current) clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => setIdle(true), IDLE_MS);
  }, []);
  const poke = useCallback(() => {
    setIdle(false);
    arm();
  }, [arm]);
  useEffect(() => () => {
    if (idleTimer.current) clearTimeout(idleTimer.current);
  }, []);
  // They stay while the book opens, at The End, and while anything else is open over the book.
  // A page read aloud to its end brings them back too, so the glowing "next" arrow is seen.
  const holdChrome = !immersive || cover !== "open" || atEnd || cardOpen || voiceOpen || reward !== null;
  const wakeKey = `${holdChrome}|${pageRead}`;
  const [shownFor, setShownFor] = useState(wakeKey);
  if (shownFor !== wakeKey) {
    setShownFor(wakeKey);
    if (!holdChrome) setIdle(false);
  }
  useEffect(() => {
    if (!holdChrome) arm();
  }, [holdChrome, pageRead, arm]);
  const chromeHidden = idle && !holdChrome;
  // On a touch screen, the first tap on a faded button only brings the buttons back.
  const swallow = useRef(false);
  const chromeProps = {
    "data-chrome": chromeHidden ? "hidden" : "shown",
    onPointerDownCapture: (e: ReactPointerEvent) => {
      swallow.current = chromeHidden && e.pointerType !== "mouse";
    },
    onClickCapture: (e: { preventDefault: () => void; stopPropagation: () => void }) => {
      if (!swallow.current) return;
      swallow.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };

  /* ----- sound and depth ----- */
  // The scene's soundscape (full-screen book only). It shares the sound toggle.
  const mood = immersive && cover !== "closed" ? ambienceFor(story, Math.max(0, at(page))) : null;
  useEffect(() => {
    setAmbience(mood);
  }, [mood]);
  useEffect(() => () => setAmbience(null), []);
  // The scene's edge colours (for the full-bleed pictures) load while the cover is still closed.
  useEffect(() => {
    if (immersive) loadEdges(story.scene);
  }, [immersive, story.scene]);
  // Layers in the pictures drift with the mouse or the phone's tilt.
  useDepth(stageRef, !reduce && cover === "open", `${page}|${turn ? turn.leaf : "-"}|${cardOpen}`);

  // Arrow keys turn pages (when the book is on screen); Escape closes the card, then the full-screen book.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const r = rootRef.current?.getBoundingClientRect();
      if (!r || r.bottom < 0 || r.top > innerHeight) return;
      if ((e.target as HTMLElement)?.closest("input,textarea")) return;
      if (voiceOpen) return;
      if (e.key === "Escape" && cardOpen) {
        setCardOpen(false);
        return;
      }
      if (immersive) poke();
      if (e.key === "ArrowRight") {
        if (cover === "closed") openCover();
        else go(page + 1);
      }
      if (e.key === "ArrowLeft") go(page - 1);
      if (e.key === "Escape" && immersive && !document.fullscreenElement && !tellApp({ type: "lali:close" })) {
        if (classroom || backHref) window.location.assign(shelfHref);
        else router.push(shelfHref);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, page, cover, openCover, immersive, router, cardOpen, voiceOpen, shelfHref, classroom, backHref, poke]);

  // The full-screen book owns the page: no scrolling underneath.
  useEffect(() => {
    if (!immersive) return;
    const html = document.documentElement;
    const before = html.style.overflow;
    html.style.overflow = "hidden";
    return () => {
      html.style.overflow = before;
    };
  }, [immersive]);

  /* ----- dragging a page with a finger or the mouse ----- */

  const toSpine = (clientX: number, clientY: number): Pt => {
    const r = bookRef.current?.getBoundingClientRect();
    if (!r) return { x: 0, y: 0 };
    return { x: clientX - r.left - (dims.current.spread ? dims.current.W : 0), y: clientY - r.top };
  };

  const onPointerDown = (e: ReactPointerEvent) => {
    if (busy || reduce || (e.pointerType === "mouse" && e.button !== 0)) return;
    const p = toSpine(e.clientX, e.clientY);
    drag.current = { id: e.pointerId, x0: p.x, y0: p.y, started: false, forward: true, lastX: e.clientX, lastT: e.timeStamp, vx: 0 };
    suppressClick.current = false;
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const { W: w, H: h, spread: sp } = dims.current;
    const p = toSpine(e.clientX, e.clientY);
    if (!d.started) {
      const dx = p.x - d.x0;
      const dy = p.y - d.y0;
      if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
      const forward = sp ? d.x0 >= 0 : dx < 0;
      if (forward ? page >= total || waiting(page) : page <= 0) {
        drag.current = null;
        return;
      }
      d.started = true;
      d.forward = forward;
      suppressClick.current = true;
      leave();
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      const cornerY = d.y0 < h / 2 ? 0 : h;
      if (forward) beginTurn(page, cornerY, 0);
      else beginTurn(page - 1, cornerY, 1);
    }
    const tr = turnRef.current;
    if (!tr) return;
    const dt = Math.max(1, e.timeStamp - d.lastT);
    d.vx = 0.7 * d.vx + 0.3 * ((e.clientX - d.lastX) / dt);
    d.lastX = e.clientX;
    d.lastT = e.timeStamp;
    let x: number;
    if (d.forward) {
      const left = sp ? -w : 0;
      x = -w + ((p.x - left) / Math.max(30, d.x0 - left)) * 2 * w;
    } else {
      const right = w;
      x = -w + ((p.x - d.x0) / Math.max(30, right - d.x0)) * 2 * w;
    }
    x = Math.min(w, Math.max(-w, x));
    applyCurl({ x, y: tr.cornerY + (p.y - d.y0) });
  };

  const onPointerUp = (e: ReactPointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || !d.started || d.id !== e.pointerId || !turnRef.current) return;
    const { W: w } = dims.current;
    const t = Math.min(1, Math.max(0, (w - pRef.current.x) / (2 * w)));
    let target: 0 | 1;
    if (d.forward) target = t > 0.3 || d.vx < -0.45 ? 1 : 0;
    else target = t < 0.7 || d.vx > 0.45 ? 0 : 1;
    const turned = d.forward ? target === 1 : target === 0;
    if (turned) playPageTurn(Math.min(1, 0.5 + Math.abs(d.vx)));
    runTo(target);
  };

  /* ----- what lies where ----- */

  const live = !turn && cover === "open";
  // Reading again starts a fresh hunt for Lali.
  const again = () => {
    setFound(new Set());
    setReadAloud(new Set());
    // A fresh read: the choices can go another way this time.
    setPicks({});
    go(plateShift);
  };
  /** The choice on the page at this position, if it has one. */
  const choiceOn = (pos: number, isLive: boolean): ChoiceState | undefined => {
    const idx = at(pos);
    if (idx < 0 || idx >= pagesInBook || !story.pages[idx].choices?.options.length) return undefined;
    return { picked: picks[idx], tried, onChoose: (o: number) => choose(idx, o), ready: pageRead && isLive };
  };
  const textFace = (pos: number, isLive: boolean, shadow: "left" | "none" = "left", l?: LeafLayout) => {
    const idx = at(pos);
    const real = idx >= 0 && idx < pagesInBook;
    return (
    <TextFace
      leaf={l}
      story={story}
      page={idx}
      pos={pos - plateShift}
      count={path.seq.length}
      name={name}
      chosen={chosen}
      canTryOther={canTryOther}
      classroom={classroom}
      choice={choiceOn(pos, isLive)}
      lang={lang}
      live={isLive}
      onRead={() => setPageRead(true)}
      onAgain={again}
      fontSize={fontSize}
      shadow={shadow}
      reduce={reduce}
      starLanded={starLanded}
      finds={{ found: finder.count, total: finder.total }}
      voice={voice}
      voiceCount={voices.voices.length}
      onNextVoice={() => setVoiceIndex((v) => v + 1)}
      // Recorded narration can't say every child's name: pages with {name} use the browser's voice.
      clip={real && !hasName(story.pages[idx][lang]) ? clipFor(idx, lang) : null}
      micListen={micListen}
      micThreshold={micThreshold}
      onReadAloud={onReadAloud}
      readAloud={{ read: path.seq.filter((p) => readAloud.has(p)).length, total: path.seq.length }}
    />
    );
  };

  const layer = (z: number): CSSProperties => ({ position: "absolute", inset: 0, zIndex: z, willChange: turn ? "transform, clip-path" : undefined });

  let pages: ReactNode = null;
  if (W > 0) {
    if (spread) {
      const L = turn?.leaf ?? -1;
      const left = turn ? [L, L + 1] : [page];
      const right = turn ? [L + 1, L] : [page];
      pages = (
        <>
          <motion.div className="absolute top-0" style={{ left: 0, width: W, height: H, opacity: leftShown }}>
            {left.map((i) => (
              <div
                key={`a${i}-${at(i)}`}
                ref={turn && i === L + 1 ? backRef : undefined}
                className="overflow-hidden rounded-l-[16px] rounded-r-[4px]"
                style={{ ...layer(turn && i === L + 1 ? 30 : 5), transformOrigin: "0 0" }}
              >
                <ArtFace story={story} page={at(i)} tap={live} finder={finder} choice={choiceOn(i, live)} lang={lang} fontSize={fontSize} />
              </div>
            ))}
          </motion.div>
          <div className="absolute top-0" style={{ left: W, width: W, height: H }}>
            {right.map((i) => (
              <div
                key={`t${i}-${at(i)}`}
                ref={turn ? (i === L ? frontRef : underRef) : undefined}
                className="overflow-hidden rounded-r-[16px] rounded-l-[4px]"
                style={layer(turn && i === L ? 20 : 10)}
              >
                {textFace(i, live)}
                {!turn && i < total && cover === "open" && <CornerHint />}
              </div>
            ))}
          </div>
          {/* spine */}
          <div className="pointer-events-none absolute top-0 z-[25] w-10 -translate-x-1/2 bg-gradient-to-r from-transparent via-black/15 to-transparent" style={{ left: W, height: H }} />
        </>
      );
    } else {
      const L = turn?.leaf ?? -1;
      const cards = turn ? [L + 1, L] : [page];
      const fullPage = (i: number, isLive: boolean, b: Bleed) => {
        const l = b.layout;
        return (
          // The full-screen page: the picture edge to edge, the words straight on its sky.
          <div className="relative h-full w-full overflow-hidden" data-leaf={l.mode} data-leaf-kind={l.kind}>
            <ArtFace story={story} page={at(i)} gutter="none" tap={isLive} finder={finder} choice={choiceOn(i, isLive)} lang={lang} fontSize={fontSize} bleed={b} />
            <div className={`absolute ${l.short ? "lali-panel-tight" : ""}`} style={{ left: l.panel.x, top: l.panel.y, width: l.panel.w, height: l.panel.h }}>
              {textFace(i, isLive, "none", l)}
            </div>
          </div>
        );
      };
      /** Which layout a page takes: a drawn page's words on its sky; the rest beside their picture. */
      const bleedAt = (i: number, sky: Bleed, side: Bleed, ending: Bleed, choosing: Bleed) => {
        const idx = at(i);
        if (idx >= pagesInBook) return ending;
        if (idx < 0 || !story.scene || story.pictures?.[idx]) return side;
        return story.pages[idx].choices?.options.length ? choosing : sky;
      };
      const card = (i: number, isLive: boolean) =>
        bleed && endBleed && sideBleed && choiceBleed ? (
          fullPage(i, isLive, bleedAt(i, bleed, sideBleed, endBleed, choiceBleed))
        ) : (
          <div className="flex h-full w-full flex-col overflow-hidden rounded-[22px] bg-paper">
            <div className="relative shrink-0" style={{ height: artH }}>
              <ArtFace story={story} page={at(i)} gutter="none" tap={isLive} finder={finder} choice={choiceOn(i, isLive)} lang={lang} fontSize={fontSize} />
            </div>
            <div className="min-h-0 flex-1">{textFace(i, isLive, "none")}</div>
          </div>
        );
      pages = (
        <>
          {cards.map((i) => (
            <div
              key={`c${i}-${at(i)}`}
              ref={turn ? (i === L ? frontRef : underRef) : undefined}
              className={leaf ? "" : "rounded-[22px]"}
              style={layer(turn && i === L ? 20 : 10)}
            >
              {card(i, live)}
              {!turn && i < total && cover === "open" && !leaf && <CornerHint />}
            </div>
          ))}
          {turn && (
            <div
              ref={backRef}
              className={`absolute top-0 bg-[linear-gradient(100deg,#F4ECD8,#FFFDF6_60%,#EFE4CA)] ${leaf ? "" : "rounded-[22px]"}`}
              style={{ left: -W, width: W, height: H, zIndex: 30, transformOrigin: "0 0", visibility: "hidden" }}
            />
          )}
        </>
      );
    }
  }

  const bookWidth = spread ? 2 * W : W;

  const book = (
    <motion.div
      ref={bookRef}
      // While a page turns, the pictures hold still (see .lali-turning in globals.css).
      className={`relative touch-pan-y select-none ${turn ? "lali-turning" : ""}`}
      style={{ width: bookWidth, height: H, x: shift }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onClickCapture={(e) => {
        if (suppressClick.current) {
          e.preventDefault();
          e.stopPropagation();
          suppressClick.current = false;
        }
      }}
    >
      {/* the hard cover behind the pages */}
      {spread && (
        <motion.div
          className="absolute -inset-3 -bottom-4 rounded-[24px] shadow-[0_12px_0_rgba(0,0,0,.18),0_40px_60px_-20px_rgba(27,42,78,.5)]"
          style={{ background: story.color, opacity: leftShown }}
        />
      )}
      {!spread && !immersive && <div className="absolute inset-0 translate-y-2 rounded-[22px] bg-black/15" />}
      {reduce ? (
        <motion.div key={page} className="absolute inset-0" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.35 }}>
          {pages}
        </motion.div>
      ) : (
        pages
      )}
      {/* light and shade on the turning page */}
      {turn && W > 0 && (
        <svg className="pointer-events-none absolute top-0 z-[40] overflow-visible" style={{ left: spread ? 0 : -W, width: 2 * W, height: H }} aria-hidden>
          <defs>
            <linearGradient ref={shadowGrad} id="lali-curl-shadow" gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor="#1B1408" stopOpacity={0.42} />
              <stop offset="0.35" stopColor="#1B1408" stopOpacity={0.12} />
              <stop offset="1" stopColor="#1B1408" stopOpacity={0} />
            </linearGradient>
            <linearGradient ref={shadeGrad} id="lali-curl-shade" gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor="#000" stopOpacity={0.32} />
              <stop offset="0.05" stopColor="#000" stopOpacity={0.08} />
              <stop offset="0.16" stopColor="#fff" stopOpacity={0.42} />
              <stop offset="0.34" stopColor="#fff" stopOpacity={0.06} />
              <stop offset="0.75" stopColor="#000" stopOpacity={0.06} />
              <stop offset="1" stopColor="#000" stopOpacity={0.2} />
            </linearGradient>
          </defs>
          <polygon ref={shadowRef} fill="url(#lali-curl-shadow)" />
          <polygon ref={shadeRef} fill="url(#lali-curl-shade)" />
        </svg>
      )}
      {/* the magic of a page turn: a sweep of light on arrival, and sparkles off the fold */}
      {W > 0 && !reduce && (
        <>
          <div className={`pointer-events-none absolute inset-0 z-[44] overflow-hidden ${immersive ? "" : spread ? "rounded-[16px]" : "rounded-[22px]"}`} aria-hidden>
            <div ref={sweepRef} className="lali-sweep" />
          </div>
          <div className="pointer-events-none absolute inset-0 z-[45]" aria-hidden>
            {Array.from({ length: SPARKS }, (_, i) => (
              <div
                key={i}
                ref={(el) => {
                  sparkRefs.current[i] = el;
                }}
                className="lali-spark"
              />
            ))}
          </div>
        </>
      )}
      {cover !== "open" && W > 0 && <BookCover story={story} W={W} H={H} insets={insets} opening={cover === "opening"} onOpen={openCover} rot={rot} fade={coverFade} />}
    </motion.div>
  );

  const prev = <Arrow dir="left" big={immersive && !short && !portrait} label="Previous page" onClick={() => go(page - 1)} disabled={page === 0 || busy} />;
  const next = (
    <Arrow
      dir="right"
      big={immersive && !short && !portrait}
      label={cover === "closed" ? "Open the book" : page === total - 1 ? "Finish the story" : "Next page"}
      onClick={() => (cover === "closed" ? openCover() : go(page + 1))}
      disabled={page === total || (busy && cover !== "closed") || (cover === "open" && waiting(page))}
      pulse={(pageRead && page < total) || cover === "closed"}
    />
  );

  // The star that flies from the end picture to the counter.
  const flyingStar = (
    <div ref={flyRef} className="pointer-events-none fixed left-0 top-0 z-[90] h-12 w-12 opacity-0 will-change-transform" aria-hidden>
      <div className="absolute -inset-3 rounded-full bg-[radial-gradient(circle,rgba(255,226,122,.7),rgba(255,226,122,0)_70%)]" />
      <StarIcon className="relative h-12 w-12" />
    </div>
  );

  // The sticker reward at the end, and the grown-ups' recorder.
  const extras = (
    <>
      {reward && atEnd && (
        <StickerReward
          stickers={reward}
          lang={lang}
          reduce={reduce}
          onDone={() => {
            setReward(null);
            if (immersive && story.grownUps) setTimeout(() => setCardOpen(true), reduce ? 400 : 900);
          }}
        />
      )}
      {voiceOpen && (
        <RecordVoiceModal story={named} lang={lang} status={voices.status} voices={voices.voices} onClose={() => setVoiceOpen(false)} onSaved={reloadVoices} />
      )}
    </>
  );

  if (!immersive) {
    return (
      <div ref={rootRef} className="w-full">
        <div ref={stageRef} className="mx-auto flex w-full justify-center" style={{ maxWidth: spread ? 980 : 480 }}>
          {book}
        </div>
        <div className="mx-auto mt-8 flex max-w-3xl flex-wrap items-center justify-center gap-4">
          {prev}
          <PageDots total={total} page={page} choiceAt={choiceAt} unsureFrom={openAt >= 0 ? openAt + 1 : -1} />
          {next}
          <LangToggle lang={lang} setLang={setLang} />
          {!classroom && <StickerBookButton lang={lang} />}
          {!classroom && (
            <RoundButton label={dict[lang].voices.openTools} onClick={() => setVoiceOpen(true)}>
              <MicIcon />
            </RoundButton>
          )}
        </div>
        {extras}
        {flyingStar}
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={story.title[lang]}
      lang={lang}
      data-reader={leaf?.mode ?? ""}
      className="lali-reader fixed left-0 top-0 z-[70] w-full overflow-hidden"
      style={{
        // Under a turning page: the page beneath sits in its shadow.
        background: `color-mix(in oklab, ${story.color} 35%, #0B1030)`,
      }}
      // iOS asks before a page may read the tilt, and only from a tap.
      onPointerUpCapture={askForTilt}
      onPointerDownCapture={poke}
      onPointerMove={(e) => {
        if (e.pointerType === "mouse") poke();
      }}
      onFocusCapture={poke}
    >
      {/* reads the screen's safe-area insets (notch, home bar) */}
      <div ref={insetRef} aria-hidden className="lali-inset-probe pointer-events-none invisible absolute left-0 top-0" />
      <div ref={stageRef} className="absolute inset-0">
        <div className="absolute inset-0">{book}</div>
      </div>

      {/* above the grown-ups card, so its language can still be switched */}
      <div
        {...chromeProps}
        className={`lali-chrome lali-topbar absolute inset-x-0 top-0 z-[65] flex items-center gap-2 ${short ? "pt-2" : "pt-3 sm:pt-4"} sm:gap-3`}
      >
        <Link
          href={shelfHref}
          onClick={(e) => {
            if (tellApp({ type: "lali:close" })) e.preventDefault();
            else if (classroom || backHref) leaveClassroom(e, shelfHref);
          }}
          aria-label="Close the book and go back to the shelf"
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white text-ink shadow-[0_3px_0_rgba(27,42,78,.18)] transition hover:-translate-y-0.5"
        >
          {Icon.close}
        </Link>
        <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
          <LangToggle lang={lang} setLang={setLang} short={narrow} />
          {/* On a small phone the sticker book waits for The End, where its button is too. */}
          {!classroom && !narrow && <StickerBookButton lang={lang} />}
          {!classroom && (
            <RoundButton label={dict[lang].voices.openTools} onClick={() => setVoiceOpen(true)}>
              <MicIcon />
            </RoundButton>
          )}
          <RoundButton label={muted ? "Turn sounds on" : "Turn sounds off"} pressed={!muted} onClick={() => setPageSoundMuted(!muted)}>
            {muted ? Icon.soundOff : Icon.soundOn}
          </RoundButton>
          {canFullscreen && (
            <RoundButton
              label={fullscreen ? "Leave full screen" : "Full screen"}
              onClick={() => {
                if (document.fullscreenElement) void document.exitFullscreen();
                else void rootRef.current?.requestFullscreen().catch(() => {});
              }}
            >
              {fullscreen ? Icon.shrink : Icon.expand}
            </RoundButton>
          )}
        </div>
      </div>

      {leaf && !portrait && (
        <>
          {/* Landscape: the arrows in the bottom corners, where thumbs are; the dots between. */}
          <div {...chromeProps} className="lali-chrome lali-side-l lali-corner absolute z-[60]">
            {prev}
          </div>
          <div {...chromeProps} className="lali-chrome lali-side-r lali-corner absolute z-[60]">
            {next}
          </div>
          <div
            {...chromeProps}
            className={`lali-chrome lali-dots-bar pointer-events-none absolute z-[60] flex justify-center ${short ? "lali-dots-short" : ""}`}
            style={{ left: leaf.region.x + (short ? 76 : 92), width: Math.max(60, leaf.region.w - 2 * (short ? 76 : 92)) }}
          >
            <PageDots total={total} page={page} light onPicture choiceAt={choiceAt} unsureFrom={openAt >= 0 ? openAt + 1 : -1} />
          </div>
        </>
      )}
      {portrait && (
        // Upright: the arrows and dots along the bottom of the screen, under the picture.
        <div {...chromeProps} className="lali-chrome lali-navbar absolute inset-x-0 bottom-0 z-[60] flex items-center justify-between gap-2">
          {prev}
          <PageDots total={total} page={page} light onPicture choiceAt={choiceAt} unsureFrom={openAt >= 0 ? openAt + 1 : -1} />
          {next}
        </div>
      )}
      {cardOpen && atEnd && story.grownUps && (
        <GrownUpsCard
          story={named}
          classroom={classroom}
          lang={lang}
          onClose={() => setCardOpen(false)}
          onAgain={() => {
            setCardOpen(false);
            again();
          }}
        />
      )}
      {extras}
      {flyingStar}
    </div>
  );
}

/** What the end-of-story sheet shows for a sticker id. */
function rewardSticker(id: string, story: Story): RewardSticker {
  if (id === storyStickerId(story.id)) return { id, color: story.color, title: story.title };
  if (id === goldenStickerId(story.id)) return { id, color: story.color, title: { en: `Golden ${story.title.en}`, am: `የወርቅ ${story.title.am}` } };
  const m = MILESTONES.find((x) => x.id === id);
  return { id, color: m?.color ?? story.color, title: m?.title ?? story.title };
}

/** A microphone, for the grown-ups' "Record your voice". */
function MicIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden>
      <rect x="8.5" y="3" width="7" height="12" rx="3.5" fill="currentColor" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M8.5 21h7" stroke="currentColor" strokeWidth={2.2} fill="none" strokeLinecap="round" />
    </svg>
  );
}

/** A folded-down corner on the page, nudging small readers to drag it. */
function CornerHint() {
  return (
    <div className="pointer-events-none absolute bottom-0 right-0 z-10 h-9 w-9 overflow-hidden rounded-br-[16px]" aria-hidden>
      <div className="lali-peek absolute bottom-0 right-0 h-9 w-9 bg-[linear-gradient(135deg,transparent_50%,#E9DDBF_50%,#F7F0DC_80%)] shadow-[-2px_-2px_6px_rgba(0,0,0,.12)]" />
    </div>
  );
}

/**
 * The closed book, as big as the screen: the story's picture edge to edge with its title. It
 * swings open like a book's cover (hinged at the left edge), showing the first page beneath.
 */
function BookCover({
  story,
  W,
  H,
  insets,
  opening,
  onOpen,
  rot,
  fade,
}: {
  story: Story;
  W: number;
  H: number;
  insets: Insets;
  opening: boolean;
  onOpen: () => void;
  rot: MotionValue<number>;
  fade: MotionValue<number>;
}) {
  const frontOpacity = useTransform(rot, [-89, -91], [1, 0]);
  const backOpacity = useTransform(rot, [-89, -91], [0, 1]);
  const scale = Math.max(0.75, Math.min(1.5, Math.min(W, H * 1.4) / 620));
  // The title sits in the sky, under the buttons, on a soft shade of the story's colour; the
  // picture's important part fills nearly the whole screen behind it.
  const titleH = insets.t + 66 + 80 * scale;
  const region = { x: insets.l, y: insets.t + 40, w: W - insets.l - insets.r, h: Math.max(80, H - insets.t - 40) };
  return (
    <motion.div className="absolute inset-0 z-50 [perspective:2600px]" style={{ opacity: fade }}>
      <motion.button
        type="button"
        aria-label={`Open ${story.title.en}`}
        onClick={onOpen}
        className="absolute left-0 top-0 block cursor-pointer [transform-style:preserve-3d]"
        style={{ width: W, height: H, rotateY: rot, transformOrigin: "0% 50%" }}
        whileHover={opening ? undefined : { rotateY: -4 }}
      >
        <motion.div className="absolute inset-0 overflow-hidden" style={{ opacity: frontOpacity, background: story.color }} data-cover-front="">
          <BleedArt story={story} page={story.coverPage} w={W} h={H} region={region} anchorY={W < H ? 0.85 : 0.4} />
          {/* the cloth of the cover shows at the spine, and a soft light falls on the title */}
          <div className="pointer-events-none absolute inset-y-0 left-0 w-6 bg-gradient-to-r from-black/25 to-transparent" />
          <div
            className="pointer-events-none absolute inset-x-0 top-0"
            style={{ height: titleH * 1.6, background: `linear-gradient(to bottom, color-mix(in oklab, ${story.color} 70%, transparent), transparent)` }}
          />
          <div className="absolute inset-x-0 flex flex-col items-center px-6 text-center text-white" style={{ top: insets.t + 66 }}>
            <p className="font-display font-black leading-[1.05] [text-shadow:0_3px_0_rgba(0,0,0,.25),0_0_24px_rgba(0,0,0,.25)]" style={{ fontSize: 40 * scale }}>
              {story.title.en}
            </p>
            <p className="mt-1 font-ethiopic font-bold text-white/95 [text-shadow:0_2px_0_rgba(0,0,0,.25)]" style={{ fontSize: 25 * scale }}>
              {story.title.am}
            </p>
            <p className="mt-2 flex items-center gap-2 font-display font-black text-white/90 [text-shadow:0_2px_0_rgba(0,0,0,.2)]" style={{ fontSize: 16 * scale }}>
              <span className="animate-float">
                <Bee size={26 * scale} />
              </span>
              Lali · ላሊ
            </p>
          </div>
        </motion.div>
        <motion.div className="absolute inset-0 [transform:scaleX(-1)]" style={{ opacity: backOpacity }}>
          <CoverBack color={story.color} />
        </motion.div>
      </motion.button>
    </motion.div>
  );
}
