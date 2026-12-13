"use client";
import { useEffect, type RefObject } from "react";
import { chapterMotion } from "./chapter-motion";
import type { makeInspection } from "./inspection-renderer";

export function useLandingMotion(rootRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = rootRef.current!;
    const hero = root.querySelector<HTMLElement>(".machine-run")!;
    const plate = root.querySelector<HTMLElement>(".machine-plate")!;

    const canvas = plate.querySelector("canvas")!;
    const poster = plate.querySelector<HTMLImageElement>(".body-plate")!;
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    const coarse = matchMedia("(pointer: coarse)");
    let gpu: ReturnType<typeof makeInspection> | undefined,
      loading = false,
      failed = false,
      epoch = 0;
    let live = true,
      visible = true,
      frame = 0,
      lastFrame = 0;
    let x = 0.5,
      y = 0.5,
      targetX = 0.5,
      targetY = 0.5,
      lastInput = -10000,
      tracking = false;
    let scan = 0,
      ratio = 1,
      slow = 0,
      lastScroll = window.scrollY,
      velocity = 0;
    let box = plate.getBoundingClientRect(),
      heroTop = 0;
    const clamp = (v: number, min: number, max: number) =>
      Math.min(max, Math.max(min, v));
    function wake() {
      if (live && !document.hidden && !frame)
        frame = requestAnimationFrame(draw);
    }
    const chapters = chapterMotion(root, wake, preference);
    function resetGpu() {
      epoch++;
      loading = false;
      gpu?.dispose();
      gpu = undefined;
      delete canvas.dataset.ready;
    }
    async function prepare() {
      if (
        !live ||
        !visible ||
        failed ||
        gpu ||
        loading ||
        document.hidden ||
        preference.matches
      )
        return;
      const id = epoch;
      loading = true;
      try {
        const code = await import("./inspection-renderer");
        await poster.decode();
        if (!live || id !== epoch) return;
        const drawing = new Image();
        drawing.src = poster.currentSrc.replace("chassis-", "inspection-");
        await drawing.decode();
        if (!live || id !== epoch || !visible || preference.matches) return;
        gpu = code.makeInspection(canvas, poster, drawing);
        measure();
        wake();
      } catch {
        if (id === epoch) failed = true;
      } finally {
        if (id === epoch) loading = false;
      }
    }
    function measure() {
      chapters.measure();
      box = plate.getBoundingClientRect();
      heroTop = hero.getBoundingClientRect().top + window.scrollY;

      ratio = Math.min(devicePixelRatio || 1, coarse.matches ? 1 : 1.4);
      wake();
    }
    function draw(now: number) {
      frame = 0;
      if (!live || document.hidden) return;
      const elapsed = lastFrame ? now - lastFrame : 16;
      const step = clamp(elapsed / 1000, 0.004, 0.08);
      const scroll = window.scrollY;
      velocity = preference.matches
        ? 0
        : velocity * 0.75 + clamp(scroll - lastScroll, -90, 90) * 0.25;
      lastScroll = scroll;
      lastFrame = now;
      if (chapters.dialog.open) {
        lastFrame = 0;
        return;
      }
      const cursorMoving = chapters.draw(scroll, velocity, step);
      if (visible) {
        const p = preference.matches
          ? 0
          : clamp((scroll - heroTop) / Math.max(1, innerHeight * 0.78), 0, 1);
        hero.style.setProperty("--run", String(p));
        hero.style.setProperty("--skew", (velocity * 0.055).toFixed(2) + "deg");
      }
      const age = now - lastInput,
        goal = plate.dataset.scan === "true" ? 1 : 0;
      const moving =
        visible && !!gpu && (age < 2600 || Math.abs(scan - goal) > 0.002);
      if (visible && gpu) {
        const ox = x,
          oy = y,
          mix = 1 - Math.exp(-24 * step);
        x += (targetX - x) * mix;
        y += (targetY - y) * mix;
        scan += (goal - scan) * mix;
        if (Math.abs(goal - scan) < 0.002) scan = goal;
        if (elapsed > 34 && elapsed < 150 && moving) slow++;
        else slow = Math.max(0, slow - 1);
        if (slow >= 12) {
          ratio = Math.max(0.65, ratio * 0.8);
          slow = 0;
        }
        const w = Math.max(1, Math.round(box.width * ratio));
        gpu.draw(
          w,
          Math.max(1, Math.round((w * 2) / 3)),
          ox,
          oy,
          x,
          y,
          tracking ? clamp(1 - age / 170, 0, 1) : 0,
          step,
          now / 1000,
          scan,
        );
        canvas.dataset.ready = "true";
      }
      if (moving || cursorMoving || Math.abs(velocity) > 0.15) wake();
      else lastFrame = 0;
    }
    function point(event: PointerEvent) {
      if (preference.matches || !visible) return;
      const bounds = plate.getBoundingClientRect();
      targetX = clamp((event.clientX - bounds.left) / bounds.width, 0, 1);
      targetY = clamp((event.clientY - bounds.top) / bounds.height, 0, 1);
      if (!tracking || performance.now() - lastInput > 450) {
        x = targetX;
        y = targetY;
      }
      tracking = true;
      lastInput = performance.now();
      wake();
    }
    function leave() {
      tracking = false;
    }
    function visibility() {
      if (document.hidden) {
        cancelAnimationFrame(frame);
        frame = 0;
        lastFrame = 0;
      } else {
        void prepare();
        wake();
      }
    }
    function changeMotion() {
      resetGpu();
      failed = false;
      void prepare();
      measure();
    }
    function lost(e: Event) {
      e.preventDefault();
      resetGpu();
      failed = true;
    }
    function restored() {
      failed = false;
      void prepare();
    }
    const observer = new IntersectionObserver((entries) => {
      chapters.observe(entries);
      for (const el of entries) {
        if (el.target === hero) visible = el.isIntersecting;
      }
      if (visible) void prepare();
      wake();
    });
    chapters.nodes.forEach((node) => observer.observe(node));
    const size = new ResizeObserver(measure);
    size.observe(plate);
    chapters.nodes.forEach((node) => size.observe(node));
    chapters.dialog.addEventListener("close", wake);
    const selection = new MutationObserver(wake);
    selection.observe(plate, {
      attributes: true,
      attributeFilter: ["data-scan"],
    });
    document.addEventListener("visibilitychange", visibility);
    preference.addEventListener("change", changeMotion);
    window.addEventListener("scroll", wake, { passive: true });
    window.addEventListener("resize", measure);
    plate.addEventListener("pointermove", point, { passive: true });
    plate.addEventListener("pointerdown", point, { passive: true });
    plate.addEventListener("pointerleave", leave);
    plate.addEventListener("pointercancel", leave);
    canvas.addEventListener("webglcontextlost", lost);
    canvas.addEventListener("webglcontextrestored", restored);
    measure();
    return () => {
      live = false;
      cancelAnimationFrame(frame);
      chapters.dialog.removeEventListener("close", wake);
      chapters.dispose();
      observer.disconnect();
      size.disconnect();
      selection.disconnect();
      document.removeEventListener("visibilitychange", visibility);
      preference.removeEventListener("change", changeMotion);
      window.removeEventListener("scroll", wake);
      window.removeEventListener("resize", measure);
      plate.removeEventListener("pointermove", point);
      plate.removeEventListener("pointerdown", point);
      plate.removeEventListener("pointerleave", leave);
      plate.removeEventListener("pointercancel", leave);
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", restored);
      const allocated = !!gpu;
      resetGpu();
      if (allocated)
        canvas
          .getContext("webgl")
          ?.getExtension("WEBGL_lose_context")
          ?.loseContext();
    };
  }, [rootRef]);
}
