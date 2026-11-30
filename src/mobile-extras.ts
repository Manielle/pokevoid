/**
 * my-version: phone comfort features.
 *  - fullscreen toggle button
 *  - keeps the screen awake while the game is open
 *  - portrait mode: big tappable buttons for the battle menu (Fight/Ball/Pokemon/Run)
 *    and for the four moves, placed under the game where thumbs can reach.
 *  - portrait mode: the same big buttons for short menus (title screen, option lists, Yes/No).
 *
 * Deliberately standalone (reads the game through window.__game) so it cannot
 * create import cycles with the game code.
 */
import { Button } from "#enums/buttons";
import i18next from "i18next";

const TYPE_COLORS: Record<number, string> = {
  0: "#9099a1", 1: "#ce4069", 2: "#8fa8dd", 3: "#ab6ac8", 4: "#d97746", 5: "#c7b78b",
  6: "#90c12c", 7: "#5269ac", 8: "#5a8ea1", 9: "#ff9c54", 10: "#4d90d5", 11: "#63bb5b",
  12: "#f3d23b", 13: "#f97176", 14: "#74cec0", 15: "#0a6dc4", 16: "#5a5366", 17: "#ec8fe6"
};

const isTouchDevice = (): boolean => window.matchMedia("(hover: none), (pointer: coarse)").matches;

function getScene(): any {
  const game = (window as any).__game;
  return game?.scene?.getScene?.("battle");
}

/* ---------- fullscreen ---------- */

function initFullscreenButton(): void {
  const btn = document.getElementById("fsBtn");
  if (!btn) {
    return;
  }
  const root = document.documentElement as any;
  const canFullscreen = !!(root.requestFullscreen || root.webkitRequestFullscreen);
  const installed = window.matchMedia("(display-mode: fullscreen), (display-mode: standalone)").matches;
  if (!canFullscreen || !isTouchDevice() || installed) {
    return;
  }
  btn.classList.add("visible");
  btn.addEventListener("click", () => {
    const doc = document as any;
    if (doc.fullscreenElement || doc.webkitFullscreenElement) {
      (doc.exitFullscreen || doc.webkitExitFullscreen)?.call(doc);
    } else {
      const request = root.requestFullscreen || root.webkitRequestFullscreen;
      Promise.resolve(request.call(root, { navigationUI: "hide" })).catch(() => {});
    }
  });
}

/* ---------- keep the screen awake ---------- */

function initWakeLock(): void {
  const nav = navigator as any;
  if (!nav.wakeLock) {
    return;
  }
  let lock: any = null;
  const acquire = (): void => {
    if (lock || document.visibilityState !== "visible") {
      return;
    }
    nav.wakeLock.request("screen").then((l: any) => {
      lock = l;
      l.addEventListener("release", () => {
        lock = null;
      });
    }).catch(() => {});
  };
  document.addEventListener("visibilitychange", acquire);
  // Some browsers only grant the lock after the first interaction.
  window.addEventListener("pointerdown", acquire, { once: true });
  acquire();
}

/* ---------- portrait battle buttons ---------- */

interface QuickEntry {
  label: string;
  sub?: string;
  color?: string;
  disabled?: boolean;
}

function commandEntries(): QuickEntry[] {
  return [
    { label: i18next.t("commandUiHandler:fight"), color: "#b8423f" },
    { label: i18next.t("commandUiHandler:ball"), color: "#b98a2c" },
    { label: i18next.t("commandUiHandler:pokemon"), color: "#3f8a4a" },
    { label: i18next.t("commandUiHandler:run"), color: "#3f6fb0" }
  ];
}

function fightEntries(scene: any): QuickEntry[] {
  const pokemon = scene.getCurrentPhase?.()?.getPokemon?.();
  const moveset: any[] = pokemon?.getMoveset?.() ?? [];
  const entries: QuickEntry[] = [];
  for (let i = 0; i < 4; i++) {
    const pokemonMove = moveset[i];
    if (!pokemonMove) {
      entries.push({ label: "-", disabled: true });
      continue;
    }
    const move = pokemonMove.getMove();
    const maxPp = pokemonMove.getMovePp();
    const pp = maxPp - pokemonMove.ppUsed;
    let type = move.type;
    try {
      type = pokemon.getMoveType(move);
    } catch {}
    entries.push({
      label: pokemonMove.getName(),
      sub: `PP ${pp}/${maxPp}`,
      color: TYPE_COLORS[type] ?? "#5a5366"
    });
  }
  return entries;
}

/** Menus mirrored as big buttons (only when every option fits without scrolling). */
const MENU_MODES = new Set([ "TITLE", "OPTION_SELECT", "CONFIRM" ]);
const MAX_MENU_BUTTONS = 8;
const MENU_COLOR = "#5b3a78";
const MENU_CANCEL_COLOR = "#4a4458";

function cleanLabel(label: string): string {
  return String(label ?? "")
    .replace(/\[\/?[a-z]+(=[^\]]*)?\]/gi, "") // BBCode tags such as [color=#fff] or [/shadow]
    .replace(/\s+/g, " ")
    .trim();
}

function menuEntries(scene: any): QuickEntry[] | null {
  const handler = scene.ui?.getHandler?.();
  const options: any[] | undefined = handler?.config?.options;
  if (!options?.length || options.length > MAX_MENU_BUTTONS) {
    return null;
  }
  const maxOptions = handler.config.maxOptions;
  if (maxOptions && options.length > maxOptions) {
    return null; // scrolling menu: leave it to the in-game list
  }
  const cancelText = cleanLabel(i18next.t("menu:cancel")).toLowerCase();
  const entries = options.map((option, i) => {
    const label = cleanLabel(option.label);
    const isCancel = label.toLowerCase() === cancelText && i === options.length - 1;
    return { label: label || "-", color: isCancel ? MENU_CANCEL_COLOR : MENU_COLOR };
  });
  return entries.some(e => e.label !== "-") ? entries : null;
}

function initQuickPanel(): void {
  const panel = document.getElementById("quickPanel");
  const touchControls = document.getElementById("touchControls");
  if (!panel || !touchControls) {
    return;
  }

  let lastKey = "";
  const buttons = Array.from(panel.querySelectorAll<HTMLElement>(".quickBtn"));

  const isPortrait = (): boolean => window.matchMedia("(orientation: portrait)").matches;

  const ensureButtons = (count: number): void => {
    while (buttons.length < count) {
      const btn = document.createElement("div");
      btn.className = "quickBtn";
      btn.innerHTML = "<span class=\"quickLabel\"></span><span class=\"quickSub\"></span>";
      const index = buttons.length;
      btn.addEventListener("click", () => onPress(btn, index));
      panel.appendChild(btn);
      buttons.push(btn);
    }
  };

  const render = (): void => {
    const mode = touchControls.dataset.uiMode ?? "";
    const scene = getScene();
    let entries: QuickEntry[] | null = null;
    try {
      if (scene && mode === "COMMAND") {
        entries = commandEntries();
      } else if (scene && mode === "FIGHT") {
        entries = fightEntries(scene);
      } else if (scene && MENU_MODES.has(mode) && isPortrait() && !scene.getCurrentPhase?.()?.slideshowController) {
        entries = menuEntries(scene);
      }
    } catch {
      entries = null;
    }

    if (!entries) {
      panel.classList.remove("visible");
      lastKey = "";
      return;
    }

    const isMenu = MENU_MODES.has(mode);
    let cursor = -1;
    if (isMenu) {
      try {
        cursor = scene.ui.getHandler().getCursor();
      } catch {}
    }

    const key = mode + cursor + JSON.stringify(entries);
    if (key !== lastKey) {
      lastKey = key;
      ensureButtons(entries.length);
      panel.classList.toggle("menu", isMenu);
      panel.classList.toggle("many", entries.length > 4);
      buttons.forEach((btn, i) => {
        const entry = entries![i];
        btn.style.display = entry ? "" : "none";
        if (!entry) {
          return;
        }
        btn.querySelector(".quickLabel")!.textContent = entry.label;
        btn.querySelector(".quickSub")!.textContent = entry.sub ?? "";
        btn.style.backgroundColor = entry.color ?? "#5a5366";
        btn.classList.toggle("disabled", !!entry.disabled);
        btn.classList.toggle("selected", i === cursor);
      });
    }
    panel.classList.add("visible");
  };

  function onPress(btn: HTMLElement, index: number): void {
    if (btn.classList.contains("disabled")) {
      return;
    }
    const scene = getScene();
    const mode = touchControls!.dataset.uiMode ?? "";
    if (!scene || (mode !== "COMMAND" && mode !== "FIGHT" && !MENU_MODES.has(mode))) {
      return;
    }
    try {
      const handler = scene.ui.getHandler();
      if (handler.getCursor() !== index) {
        handler.setCursor(index);
      }
      handler.processInput(Button.ACTION);
    } catch (e) {
      console.warn("[quickPanel]", e);
    }
    window.setTimeout(render, 60);
    window.setTimeout(render, 350);
  }

  buttons.forEach((btn, index) => btn.addEventListener("click", () => onPress(btn, index)));

  new MutationObserver(render).observe(touchControls, { attributes: true, attributeFilter: [ "data-ui-mode" ] });
  window.addEventListener("orientationchange", () => window.setTimeout(render, 200));
  // PP, the active Pokemon, menu contents and the menu cursor change without a mode change.
  window.setInterval(() => {
    const mode = touchControls.dataset.uiMode ?? "";
    if (panel.classList.contains("visible") || mode === "COMMAND" || mode === "FIGHT" || MENU_MODES.has(mode)) {
      render();
    }
  }, 300);
}

function init(): void {
  initFullscreenButton();
  initWakeLock();
  initQuickPanel();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
