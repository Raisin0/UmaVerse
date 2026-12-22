"use strict";

(() => {
  const STORAGE_KEY = "umaverse.preferences";
  const root = document.documentElement;
  const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  const controls = {
    animations: document.querySelector("#ui-animations-toggle"),
    intensity: document.querySelector("#animation-intensity"),
    reducedMotion: document.querySelector("#reduced-motion-mode"),
  };
  const settingsLink = document.querySelector("#settings-nav");
  const settingsModal = document.querySelector("#settings-modal");
  const closeSettingsButton = document.querySelector("#close-settings");
  const status = document.querySelector("#settings-status");

  const defaults = {
    animationsEnabled: true,
    intensity: "normal",
    reducedMotion: "system",
  };

  function readPreferences() {
    try {
      const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "null");
      if (!saved || typeof saved !== "object" || Array.isArray(saved)) {
        return { ...defaults };
      }
      return {
        animationsEnabled: typeof saved.animationsEnabled === "boolean"
          ? saved.animationsEnabled
          : defaults.animationsEnabled,
        intensity: saved.intensity === "subtle" || saved.intensity === "normal"
          ? saved.intensity
          : defaults.intensity,
        reducedMotion: ["system", "reduce", "allow"].includes(saved.reducedMotion)
          ? saved.reducedMotion
          : defaults.reducedMotion,
      };
    } catch {
      return { ...defaults };
    }
  }

  let preferences = readPreferences();

  function isReducedMotion() {
    if (preferences.reducedMotion === "reduce") return true;
    if (preferences.reducedMotion === "allow") return false;
    return mediaQuery.matches;
  }

  function applyPreferences() {
    const reduced = isReducedMotion();
    const animationsEnabled = preferences.animationsEnabled && !reduced;
    root.dataset.uiAnimations = preferences.animationsEnabled ? "on" : "off";
    root.dataset.motionIntensity = preferences.intensity;
    root.dataset.reducedMotion = reduced ? "on" : "off";
    root.dataset.effectiveUiMotion = animationsEnabled ? "on" : "off";

    controls.animations.checked = preferences.animationsEnabled;
    controls.intensity.value = preferences.intensity;
    controls.intensity.disabled = !preferences.animationsEnabled;
    controls.reducedMotion.value = preferences.reducedMotion;
    status.textContent = preferences.reducedMotion === "system"
      ? `Using system reduced-motion preference (${mediaQuery.matches ? "on" : "off"}).`
      : preferences.reducedMotion === "reduce"
        ? "Reduced motion is always enabled."
        : "System reduced-motion preference is overridden.";
  }

  function savePreferences() {
    let saved = true;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
    } catch {
      saved = false;
    }
    applyPreferences();
    if (!saved) {
      status.textContent = "Preferences apply for this visit, but could not be saved.";
    }
  }

  function updateSettingsExpanded() {
    settingsLink.setAttribute("aria-expanded", String(settingsModal.open));
  }

  controls.animations.addEventListener("change", () => {
    preferences.animationsEnabled = controls.animations.checked;
    savePreferences();
  });
  controls.intensity.addEventListener("change", () => {
    preferences.intensity = controls.intensity.value;
    savePreferences();
  });
  controls.reducedMotion.addEventListener("change", () => {
    preferences.reducedMotion = controls.reducedMotion.value;
    savePreferences();
  });

  settingsLink.addEventListener("click", () => {
    if (settingsModal.open) {
      settingsModal.close();
    } else {
      settingsModal.showModal();
      updateSettingsExpanded();
    }
  });
  closeSettingsButton.addEventListener("click", () => settingsModal.close());
  settingsModal.addEventListener("click", (event) => {
    if (event.target === settingsModal) {
      settingsModal.close();
    }
  });
  settingsModal.addEventListener("close", updateSettingsExpanded);
  if (typeof mediaQuery.addEventListener === "function") {
    mediaQuery.addEventListener("change", applyPreferences);
  } else if (typeof mediaQuery.addListener === "function") {
    mediaQuery.addListener(applyPreferences);
  }

  applyPreferences();
  updateSettingsExpanded();
})();
