"use client";

import { useEffect, useId, useRef, useState } from "react";
import { motion, useReducedMotion, useSpring, useTransform } from "framer-motion";
import { cn } from "@/lib/utils";

// Calm, mature pacing (ms): wait 16s of stillness before starting emotes,
// and keep a 15–20s gap between each emote.
const CALM_AFTER = 16000;
const EMOTE_GAP_MIN = 15000;
const EMOTE_GAP_MAX = 20000;
const STARE_MS = 4200;
const PLUSMINUS_MS = 3200;
const SLOT_MS = 3800;
const SLEEP_MS = 12000;
const DIZZY_MS = 2800;

const rand = (min, max) => min + Math.random() * (max - min);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const pick = (list) => list[Math.floor(Math.random() * list.length)];

const SLOT_SHAPES = ["diamond", "star", "triangle", "ring", "plus", "heart"];

function SlotGlyph({ kind, cx, cy, fill }) {
  switch (kind) {
    case "diamond":
      return (
        <polygon
          points={`${cx},${cy - 7} ${cx + 6.5},${cy} ${cx},${cy + 7} ${cx - 6.5},${cy}`}
          fill={fill}
        />
      );
    case "star":
      return (
        <polygon
          points={`${cx},${cy - 7.5} ${cx + 2.1},${cy - 2.3} ${cx + 7.5},${cy - 2.3} ${cx + 3.2},${cy + 1.2} ${cx + 4.8},${cy + 6.8} ${cx},${cy + 3.5} ${cx - 4.8},${cy + 6.8} ${cx - 3.2},${cy + 1.2} ${cx - 7.5},${cy - 2.3} ${cx - 2.1},${cy - 2.3}`}
          fill={fill}
        />
      );
    case "triangle":
      return (
        <polygon
          points={`${cx},${cy - 6.8} ${cx + 6.8},${cy + 5.8} ${cx - 6.8},${cy + 5.8}`}
          fill={fill}
        />
      );
    case "ring":
      return <circle cx={cx} cy={cy} r="5.6" fill="none" stroke={fill} strokeWidth="2.6" />;
    case "plus":
      return (
        <g fill={fill}>
          <rect x={cx - 6.2} y={cy - 1.7} width="12.4" height="3.4" rx="1.7" />
          <rect x={cx - 1.7} y={cy - 6.2} width="3.4" height="12.4" rx="1.7" />
        </g>
      );
    case "heart":
      return (
        <path
          d={`M${cx} ${cy + 6} C${cx - 8} ${cy + 1} ${cx - 8} ${cy - 6} ${cx - 3.5} ${cy - 6} C${cx - 1.2} ${cy - 6} ${cx} ${cy - 3.8} ${cx} ${cy - 3.8} C${cx} ${cy - 3.8} ${cx + 1.2} ${cy - 6} ${cx + 3.5} ${cy - 6} C${cx + 8} ${cy - 6} ${cx + 8} ${cy + 1} ${cx} ${cy + 6} Z`}
          fill={fill}
        />
      );
    default:
      return <circle cx={cx} cy={cy} r="5.5" fill={fill} />;
  }
}

/**
 * Clio, the ClearBill assistant.
 * Restrained 3D rounded cube with cursor-tracking parallax eyes, straight-stare
 * slowly enlarging eyes, single-eye blinks, +/- eyes, slot-machine random shapes,
 * sleep, and dizzy spiral eyes.
 */
export function Clio({ size = 96, auditing = false, className }) {
  const uid = useId().replace(/:/g, "");
  const ref = useRef(null);
  const reduce = useReducedMotion();
  const reduceRef = useRef(reduce);
  const [mood, setMood] = useState("awake");
  const [blinkState, setBlinkState] = useState("none"); // "none" | "both" | "left" | "right"
  const [pmFlip, setPmFlip] = useState(false);
  const [slotSpinning, setSlotSpinning] = useState(false);
  const [slotResult, setSlotResult] = useState(["diamond", "star"]);

  // Normalized gaze (-1..1) driven by smooth springs
  const nx = useSpring(0, { stiffness: 150, damping: 18 });
  const ny = useSpring(0, { stiffness: 150, damping: 18 });

  // 3D rounded-cube tilt + front-face parallax over the cube depth shell
  const cubeRotateY = useTransform(nx, [-1, 1], [-20, 20]);
  const cubeRotateX = useTransform(ny, [-1, 1], [16, -16]);
  const faceParallaxX = useTransform(nx, [-1, 1], [-3.2, 3.2]);
  const faceParallaxY = useTransform(ny, [-1, 1], [-2.5, 2.5]);

  // Expressive curved-surface eye movement + subtle 3D perspective foreshortening
  const eyeGroupX = useTransform(nx, [-1, 1], [-12.5, 12.5]);
  const eyeGroupY = useTransform(ny, [-1, 1], [-9, 9]);
  const leftEyeScaleX = useTransform(nx, [-1, 0, 1], [0.78, 1, 1.05]);
  const rightEyeScaleX = useTransform(nx, [-1, 0, 1], [1.05, 1, 0.78]);

  const live = useRef({
    mood: "awake",
    lastMove: Date.now(),
    transient: null,
    transientUntil: 0,
    nextEmoteAt: 0,
    emoteIndex: 0,
    spin: null,
    clicks: [],
  });

  useEffect(() => {
    reduceRef.current = reduce;
  }, [reduce]);


  // Mature idle ticker: wait 16s after cursor stillness, then cycle emotes with 15–20s gaps.
  useEffect(() => {
    const EMOTES = [
      { kind: "stare", ms: STARE_MS },
      { kind: "plusminus", ms: PLUSMINUS_MS },
      { kind: "slot", ms: SLOT_MS },
      { kind: "sleep", ms: SLEEP_MS },
    ];

    function tick() {
      const now = Date.now();
      const v = live.current;
      const idle = now - v.lastMove;
      const quiet = reduceRef.current;
      let next;

      if (v.transient && now < v.transientUntil) {
        next = v.transient;
      } else {
        if (v.transient) {
          v.transient = null;
          v.nextEmoteAt = now + rand(EMOTE_GAP_MIN, EMOTE_GAP_MAX);
        }

        if (idle >= CALM_AFTER) {
          next = "calm";
          if (!v.nextEmoteAt) v.nextEmoteAt = now + rand(1200, 3200);
          if (!quiet && now >= v.nextEmoteAt) {
            const chosen = EMOTES[v.emoteIndex % EMOTES.length];
            v.emoteIndex += 1;
            v.transient = chosen.kind;
            v.transientUntil = now + chosen.ms;
            next = chosen.kind;
          }
        } else {
          v.nextEmoteAt = 0;
          next = "awake";
        }
      }

      if (v.mood !== next) {
        v.mood = next;
        setMood(next);
      }
    }

    const id = setInterval(tick, 300);
    return () => clearInterval(id);
  }, []);

  // Setup per-emote random visual state when mood enters plusminus or slot
  useEffect(() => {
    if (mood === "plusminus") {
      setPmFlip(Math.random() > 0.5);
    }
    if (mood === "slot") {
      setSlotSpinning(true);
      const timer = setTimeout(() => {
        setSlotResult([pick(SLOT_SHAPES), pick(SLOT_SHAPES)]);
        setSlotSpinning(false);
      }, 1250);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [mood]);

  // Cursor tracking + dizzy detection
  useEffect(() => {
    function trigger(kind, ms) {
      const v = live.current;
      v.transient = kind;
      v.transientUntil = Date.now() + ms;
      v.mood = kind;
      setMood(kind);
    }

    function onMove(event) {
      const v = live.current;
      const now = Date.now();
      v.lastMove = now;
      v.nextEmoteAt = 0;
      if (v.transient && v.transient !== "dizzy") {
        v.transient = null;
      }

      const el = ref.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const dx = event.clientX - (rect.left + rect.width / 2);
      const dy = event.clientY - (rect.top + rect.height / 2);

      if (v.mood !== "dizzy") {
        nx.set(clamp(dx / 240, -1, 1));
        ny.set(clamp(dy / 220, -1, 1));
      }

      const dist = Math.hypot(dx, dy);
      if (!reduceRef.current && dist > 8 && dist < 190) {
        const angle = Math.atan2(dy, dx);
        const sp = v.spin;
        if (!sp || now - sp.t > 350) {
          v.spin = { angle, total: 0, t: now };
        } else {
          let delta = angle - sp.angle;
          if (delta > Math.PI) delta -= 2 * Math.PI;
          if (delta < -Math.PI) delta += 2 * Math.PI;
          sp.total += Math.abs(delta);
          sp.angle = angle;
          sp.t = now;
          if (sp.total > Math.PI * 3) {
            v.spin = null;
            trigger("dizzy", DIZZY_MS);
          }
        }
      }
    }

    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, [nx, ny]);

  // Calm idle glances (unhurried)
  useEffect(() => {
    if (mood !== "calm") return undefined;
    let timer;
    const glance = () => {
      nx.set(pick([-0.85, -0.45, 0, 0.45, 0.85]));
      ny.set(pick([-0.45, 0, 0.4]));
      timer = setTimeout(glance, rand(3400, 5800));
    };
    glance();
    return () => clearTimeout(timer);
  }, [mood, nx, ny]);

  // Center gaze straight at user on stare / sleep / dizzy / slot / plusminus
  useEffect(() => {
    if (
      mood === "stare" ||
      mood === "sleep" ||
      mood === "dizzy" ||
      mood === "slot" ||
      mood === "plusminus"
    ) {
      nx.set(0);
      ny.set(0);
    }
  }, [mood, nx, ny]);

  // Natural blinking — sometimes blinks ONE eye singly (left or right wink)
  useEffect(() => {
    let timer;
    let off;
    const doBlink = () => {
      const roll = Math.random();
      const mode = roll < 0.22 ? "left" : roll < 0.44 ? "right" : "both";
      setBlinkState(mode);
      off = setTimeout(() => setBlinkState("none"), mode === "both" ? 130 : 210);
      timer = setTimeout(doBlink, rand(3000, 6200));
    };
    timer = setTimeout(doBlink, 2200);
    return () => {
      clearTimeout(timer);
      clearTimeout(off);
    };
  }, []);

  function onClick() {
    const v = live.current;
    const now = Date.now();
    v.clicks = [...v.clicks.filter((t) => now - t < 900), now];
    if (v.clicks.length >= 3 && !reduceRef.current) {
      v.clicks = [];
      v.transient = "dizzy";
      v.transientUntil = now + DIZZY_MS;
      v.mood = "dizzy";
      setMood("dizzy");
    }
  }

  const sleeping = mood === "sleep";
  const dizzy = mood === "dizzy";
  const staring = mood === "stare";
  const isPlusMinus = mood === "plusminus";
  const isSlot = mood === "slot";

  const leftScaleY = sleeping
    ? 0.1
    : staring
      ? 1.38
      : blinkState === "both" || blinkState === "left"
        ? 0.1
        : 1;
  const rightScaleY = sleeping
    ? 0.1
    : staring
      ? 1.38
      : blinkState === "both" || blinkState === "right"
        ? 0.1
        : 1;

  return (
    <div
      ref={ref}
      onClick={onClick}
      role="img"
      aria-label="Clio, your ClearBill assistant"
      className={cn("relative shrink-0 select-none", className)}
      style={{ width: size, height: size, perspective: 320 }}
    >
      <motion.div
        className="h-full w-full"
        style={{
          rotateY: reduce ? 0 : cubeRotateY,
          rotateX: reduce ? 0 : cubeRotateX,
          transformStyle: "preserve-3d",
        }}
      >
        <svg viewBox="0 0 100 100" width={size} height={size} overflow="visible" aria-hidden="true">
          <defs>
            {/* Restrained 3D rounded-cube outer bevel/depth shell */}
            <linearGradient id={`${uid}-shell`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#3B3F46" />
              <stop offset="55%" stopColor="#1D2024" />
              <stop offset="100%" stopColor="#0E1013" />
            </linearGradient>

            {/* Restrained front cube face (no black window) */}
            <linearGradient id={`${uid}-face`} x1="0.15" y1="0" x2="0.85" y2="1">
              <stop offset="0%" stopColor="#2B2E34" />
              <stop offset="50%" stopColor="#1E2024" />
              <stop offset="100%" stopColor="#16181B" />
            </linearGradient>

            {/* Clean white-silver eye fill */}
            <linearGradient id={`${uid}-eye`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#FFFFFF" />
              <stop offset="100%" stopColor="#D4D8DF" />
            </linearGradient>

            <clipPath id={`${uid}-face-clip`}>
              <rect x="12" y="10" width="76" height="76" rx="20" />
            </clipPath>

            <clipPath id={`${uid}-slot-left`}>
              <rect x="30" y="34" width="20" height="26" rx="6" />
            </clipPath>
            <clipPath id={`${uid}-slot-right`}>
              <rect x="50" y="34" width="20" height="26" rx="6" />
            </clipPath>
          </defs>

          <motion.g
            animate={{
              rotate: dizzy ? [0, -8, 8, -5, 5, 0] : 0,
              scale: sleeping || auditing ? [1, 1.024, 1] : 1,
            }}
            transition={{
              rotate: dizzy ? { duration: 1.1, repeat: Infinity, ease: "easeInOut" } : { duration: 0.25 },
              scale:
                sleeping || auditing
                  ? { duration: auditing ? 1.8 : 3.8, repeat: Infinity, ease: "easeInOut" }
                  : { duration: 0.3 },
            }}
          >
            {/* 3D Rounded Cube depth base */}
            <rect x="9" y="11" width="82" height="82" rx="23" fill={`url(#${uid}-shell)`} />

            {/* Subtle top-left bevel highlight on the cube rim */}
            <path
              d="M28 11.5 H72 C81 11.5 88.5 19 88.5 28"
              fill="none"
              stroke="#FFFFFF"
              strokeOpacity="0.14"
              strokeWidth="1.2"
              strokeLinecap="round"
            />

            {/* Front cube face with subtle 3D parallax (clean, no black window) */}
            <motion.g style={{ x: faceParallaxX, y: faceParallaxY }}>
              <rect x="12" y="10" width="76" height="76" rx="20" fill={`url(#${uid}-face)`} />

              <g clipPath={`url(#${uid}-face-clip)`}>
                {/* Eyes layer */}
                <motion.g style={{ x: eyeGroupX, y: eyeGroupY }}>
                  <motion.g
                    animate={{
                      rotate: dizzy ? [0, 360] : 0,
                      scale: staring ? 1.24 : 1,
                    }}
                    transition={{
                      rotate: dizzy ? { duration: 0.7, repeat: Infinity, ease: "linear" } : { duration: 0.35 },
                      scale: staring ? { duration: 2.2, ease: "easeInOut" } : { duration: 0.4, ease: "easeOut" },
                    }}
                  >
                    {isPlusMinus ? (
                      /* +/- eyes */
                      <g fill={`url(#${uid}-eye)`}>
                        {pmFlip ? (
                          <>
                            <rect x="33.5" y="45.2" width="13" height="3.6" rx="1.8" />
                            <rect x="53.5" y="45.2" width="13" height="3.6" rx="1.8" />
                            <rect x="58.2" y="40.5" width="3.6" height="13" rx="1.8" />
                          </>
                        ) : (
                          <>
                            <rect x="33.5" y="45.2" width="13" height="3.6" rx="1.8" />
                            <rect x="38.2" y="40.5" width="3.6" height="13" rx="1.8" />
                            <rect x="53.5" y="45.2" width="13" height="3.6" rx="1.8" />
                          </>
                        )}
                      </g>
                    ) : isSlot ? (
                      /* Slot machine eyes rolling through random shapes */
                      <g>
                        <g clipPath={`url(#${uid}-slot-left)`}>
                          {slotSpinning ? (
                            <motion.g
                              animate={{ y: [-72, 0] }}
                              transition={{ duration: 0.32, repeat: Infinity, ease: "linear" }}
                            >
                              {SLOT_SHAPES.map((shape, idx) => (
                                <SlotGlyph
                                  key={`l-${shape}`}
                                  kind={shape}
                                  cx={40}
                                  cy={47 + idx * 18}
                                  fill={`url(#${uid}-eye)`}
                                />
                              ))}
                            </motion.g>
                          ) : (
                            <motion.g
                              initial={{ y: -12, opacity: 0.6 }}
                              animate={{ y: 0, opacity: 1 }}
                              transition={{ type: "spring", stiffness: 360, damping: 18 }}
                            >
                              <SlotGlyph kind={slotResult[0]} cx={40} cy={47} fill={`url(#${uid}-eye)`} />
                            </motion.g>
                          )}
                        </g>
                        <g clipPath={`url(#${uid}-slot-right)`}>
                          {slotSpinning ? (
                            <motion.g
                              animate={{ y: [-72, 0] }}
                              transition={{ duration: 0.27, repeat: Infinity, ease: "linear" }}
                            >
                              {[...SLOT_SHAPES].reverse().map((shape, idx) => (
                                <SlotGlyph
                                  key={`r-${shape}`}
                                  kind={shape}
                                  cx={60}
                                  cy={47 + idx * 18}
                                  fill={`url(#${uid}-eye)`}
                                />
                              ))}
                            </motion.g>
                          ) : (
                            <motion.g
                              initial={{ y: -12, opacity: 0.6 }}
                              animate={{ y: 0, opacity: 1 }}
                              transition={{ type: "spring", stiffness: 360, damping: 18 }}
                            >
                              <SlotGlyph kind={slotResult[1]} cx={60} cy={47} fill={`url(#${uid}-eye)`} />
                            </motion.g>
                          )}
                        </g>
                      </g>
                    ) : dizzy ? (
                      /* Crisp spiral dizzy eyes */
                      <g fill="none" stroke={`url(#${uid}-eye)`} strokeWidth="2.4" strokeLinecap="round">
                        <path d="M40 47 m0 0 a1.5 1.5 0 0 1 1.5 -1.5 a3 3 0 0 1 3 3 a4.8 4.8 0 0 1 -4.8 4.8 a6.4 6.4 0 0 1 -6.4 -6.4 a7.8 7.8 0 0 1 7.8 -7.8" />
                        <path d="M60 47 m0 0 a1.5 1.5 0 0 1 1.5 -1.5 a3 3 0 0 1 3 3 a4.8 4.8 0 0 1 -4.8 4.8 a6.4 6.4 0 0 1 -6.4 -6.4 a7.8 7.8 0 0 1 7.8 -7.8" />
                      </g>
                    ) : (
                      /* Default / Calm / Stare / Sleep capsule eyes with single-eye blink */
                      <g>
                        <motion.rect
                          x="35.5"
                          y="38.5"
                          width="9"
                          height="16.5"
                          rx="4.5"
                          fill={`url(#${uid}-eye)`}
                          style={{ scaleX: leftEyeScaleX, originX: "40px", originY: "46.75px" }}
                          animate={{ scaleY: leftScaleY }}
                          transition={{ duration: staring ? 2.2 : 0.11, ease: "easeInOut" }}
                        />
                        <motion.rect
                          x="55.5"
                          y="38.5"
                          width="9"
                          height="16.5"
                          rx="4.5"
                          fill={`url(#${uid}-eye)`}
                          style={{ scaleX: rightEyeScaleX, originX: "60px", originY: "46.75px" }}
                          animate={{ scaleY: rightScaleY }}
                          transition={{ duration: staring ? 2.2 : 0.11, ease: "easeInOut" }}
                        />
                      </g>
                    )}
                  </motion.g>
                </motion.g>
              </g>
            </motion.g>
          </motion.g>
        </svg>
      </motion.div>

      {sleeping && (
        <span aria-hidden className="pointer-events-none absolute font-brand font-bold text-zinc-400" style={{ left: "78%", top: "2%" }}>
          {[0, 1, 2].map((i) => (
            <motion.span
              key={i}
              className="absolute left-0 top-0 leading-none"
              style={{ fontSize: 8 + i * 3 }}
              animate={{ opacity: [0, 1, 0], y: [0, -10, -18], x: [0, 4 + i * 2, 8 + i * 3] }}
              transition={{ duration: 2.6, repeat: Infinity, delay: i * 0.8, ease: "easeOut" }}
            >
              z
            </motion.span>
          ))}
        </span>
      )}
    </div>
  );
}
