// Scene composition and the contextual pointer share the inspection renderer's clock.
export function chapterMotion(
  root: HTMLElement,
  wake: () => void,
  motion: MediaQueryList,
) {
  const nodes = Array.from(root.querySelectorAll<HTMLElement>("[data-scene]"));
  const scenes = nodes.map((node) => ({
    node,
    visible: false,
    heading: node.querySelector<HTMLElement>(
      ".bench-intro h2,.load-heading h2,.archive-heading h2",
    ),
  }));
  const benchTitle = root.querySelector<HTMLElement>("#bench-title")!;
  const titleObserver = new IntersectionObserver(
    ([entry]) => {
      if (entry.intersectionRatio >= 0.65) benchTitle.dataset.reveal = "in";
      else if (!entry.isIntersecting) benchTitle.dataset.reveal = "ready";
    },
    { threshold: [0, 0.65] },
  );
  titleObserver.observe(benchTitle);
  const bar = root.querySelector<HTMLElement>(".chapter-progress i")!;
  const cursor = root.querySelector<HTMLElement>(".scene-cursor")!;
  const letters = Array.from(
    root.querySelectorAll<HTMLElement>(".finish-word span"),
  );
  const word = root.querySelector<HTMLElement>(".finish-word")!;
  const dialog = root.querySelector<HTMLDialogElement>(".chapter-dialog")!;
  const fine = matchMedia("(hover:hover) and (pointer:fine)");
  const abort = new AbortController(),
    options = { passive: true, signal: abort.signal };
  let cx = 0,
    cy = 0,
    tx = 0,
    ty = 0,
    label = "",
    last = 0,
    pageHeight = 1,
    previous = -1,
    dirty = true,
    wordActive = false;
  const archive = root.querySelector<HTMLElement>("#strategy")!;
  const plate = root.querySelector(".machine-plate");
  let traceTime = 0;
  const pauseTrace = () => {
    if (archive.dataset.playing === "true")
      archive.dispatchEvent(new Event("trace-pause"));
  };
  const transport = new MutationObserver(() => {
    traceTime = 0;
    wake();
  });
  transport.observe(archive, {
    attributes: true,
    attributeFilter: ["data-playing"],
  });
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.hidden) pauseTrace();
    },
    options,
  );
  dialog.addEventListener(
    "toggle",
    () => {
      if (dialog.open) {
        hide();
        pauseTrace();
      }
    },
    options,
  );
  function hide() {
    label = "";
    delete cursor.dataset.active;
    if (wordActive) {
      for (const letter of letters) letter.style.removeProperty("--lift");
      wordActive = false;
    }
  }
  function pointer(ev: PointerEvent) {
    if (
      !fine.matches ||
      motion.matches ||
      dialog.open ||
      ev.pointerType !== "mouse" ||
      ev.buttons
    ) {
      hide();
      return;
    }
    const el = ev.target instanceof Element ? ev.target : null;
    const target = el?.closest<HTMLElement>(
      "[data-cursor], .machine-plate, .ls-entry, .ex-buttons button, .part-pin, .track-list button, .part-crop, .ls-explore",
    );
    if (!target) {
      hide();
      return;
    }
    const name =
      target.dataset.cursor ||
      (target === plate
        ? "INSPECT"
        : target.classList.contains("ls-entry")
          ? "ENTER"
          : target.matches("button")
            ? "SELECT"
            : "EXPLORE");
    if (!label) {
      cx = ev.clientX;
      cy = ev.clientY;
    }
    const elapsed = Math.max(8, ev.timeStamp - last);
    const speed = Math.min(
      1,
      Math.hypot(ev.clientX - tx, ev.clientY - ty) / elapsed,
    );
    tx = ev.clientX;
    ty = ev.clientY;
    last = ev.timeStamp;
    cursor.style.setProperty("--pulse", (1 + 0.1 * speed).toFixed(2));
    if (label !== name) {
      cursor.textContent = name;
      label = name;
    }
    cursor.dataset.active = "true";
    if (target === word) {
      wordActive = true;
      const b = word.getBoundingClientRect(),
        u = (tx - b.left) / b.width;
      letters.forEach((l, i) =>
        l.style.setProperty(
          "--lift",
          Math.max(
            0,
            1 - Math.abs(i + 0.5 - u * letters.length) / 1.85,
          ).toFixed(3),
        ),
      );
    } else if (wordActive) {
      letters.forEach((l) => l.style.removeProperty("--lift"));
      wordActive = false;
    }
    wake();
  }
  function measure() {
    pageHeight = Math.max(1, root.scrollHeight - innerHeight);
    dirty = true;
  }
  function observe(entries: IntersectionObserverEntry[]) {
    entries.forEach((e) => {
      const s = scenes.find((s) => s.node === e.target);
      if (s) {
        s.visible = e.isIntersecting;
        s.node.dataset.visible = String(s.visible);
        if (s.visible) s.node.dataset.visited = "true";
        if (s.node === archive && !s.visible) pauseTrace();
      }
    });
    dirty = true;
  }
  let shear = "";
  function draw(scroll: number, velocity: number, step: number) {
    if (dirty || previous !== scroll) {
      const f = Math.max(0, Math.min(1, scroll / pageHeight));
      bar.style.transform = "scaleX(" + f.toFixed(4) + ")";
      dirty = false;
      previous = scroll;
    }
    const angle = motion.matches
      ? 0
      : Math.round(Math.max(-1.8, Math.min(1.8, velocity * 0.04)) * 5) / 5;
    const nextShear = angle ? "skewY(" + angle + "deg)" : "";
    if (nextShear !== shear) {
      shear = nextShear;
      for (const scene of scenes)
        if (scene.heading && (scene.visible || !angle))
          scene.heading.style.transform = shear;
    }
    const playing =
      archive.dataset.visible === "true" && archive.dataset.playing === "true";
    if (playing) {
      traceTime += step;
      if (traceTime >= 0.18) {
        traceTime -= 0.18;
        archive.dispatchEvent(new Event("trace-step"));
      }
    }
    if (!label) return playing;
    const gain = 1 - Math.exp(-26 * step);
    cx += (tx - cx) * gain;
    cy += (ty - cy) * gain;
    cursor.style.transform =
      "translate3d(" +
      Math.min(innerWidth - 86, cx + 15).toFixed(1) +
      "px," +
      Math.min(innerHeight - 38, cy + 16).toFixed(1) +
      "px,0) scale(var(--pulse))";
    return playing || Math.abs(cx - tx) + Math.abs(cy - ty) > 0.25;
  }
  root.addEventListener("pointermove", pointer, options);
  root.addEventListener("pointerleave", hide, options);
  root.addEventListener("pointerdown", hide, options);
  window.addEventListener("keydown", hide, options);
  window.addEventListener("blur", hide, options);
  motion.addEventListener("change", hide, options);
  return {
    nodes,
    measure,
    observe,
    draw,
    dialog,
    dispose: () => {
      titleObserver.disconnect();
      transport.disconnect();
      abort.abort();
      hide();
    },
  };
}
