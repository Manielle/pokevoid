/**
 * my-version: phone comfort features.
 *  - fullscreen toggle button
 *  - keeps the screen awake while the game is open
 *  - portrait mode: big tappable buttons for the battle menu (Fight/Ball/Pokemon/Run)
 *    and for the four moves, placed under the game where thumbs can reach.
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

function initQuickPanel(): void {
  const panel = document.getElementById("quickPanel");
  const touchControls = document.getElementById("touchControls");
  if (!panel || !touchControls) {
    return;
  }

  const buttons = Array.from(panel.querySelectorAll<HTMLElement>(".quickBtn"));
  let lastKey = "";

  const render = (): void => {
    const mode = touchControls.dataset.uiMode;
    const scene = getScene();
    let entries: QuickEntry[] | null = null;
    try {
      if (scene && mode === "COMMAND") {
        entries = commandEntries();
      } else if (scene && mode === "FIGHT") {
        entries = fightEntries(scene);
      }
    } catch {
      entries = null;
    }

    if (!entries) {
      panel.classList.remove("visible");
      lastKey = "";
      return;
    }

    const key = mode + JSON.stringify(entries);
    if (key !== lastKey) {
      lastKey = key;
      buttons.forEach((btn, i) => {
        const entry = entries![i];
        btn.querySelector(".quickLabel")!.textContent = entry.label;
        btn.querySelector(".quickSub")!.textContent = entry.sub ?? "";
        btn.style.backgroundColor = entry.color ?? "#5a5366";
        btn.classList.toggle("disabled", !!entry.disabled);
      });
    }
    panel.classList.add("visible");
  };

  buttons.forEach((btn, index) => {
    btn.addEventListener("click", () => {
      if (btn.classList.contains("disabled")) {
        return;
      }
      const scene = getScene();
      const mode = touchControls.dataset.uiMode;
      if (!scene || (mode !== "COMMAND" && mode !== "FIGHT")) {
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
    });
  });

  new MutationObserver(render).observe(touchControls, { attributes: true, attributeFilter: [ "data-ui-mode" ] });
  // PP and the active Pokemon change without a mode change (double battles, PP use).
  window.setInterval(() => {
    if (panel.classList.contains("visible") || touchControls.dataset.uiMode === "COMMAND" || touchControls.dataset.uiMode === "FIGHT") {
      render();
    }
  }, 500);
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
