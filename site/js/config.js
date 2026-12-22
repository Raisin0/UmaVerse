"use strict";

(() => {
  const resolvedAssets = new Map();
  const cssAssetVariables = {
    "backgrounds.panelTexture": "--asset-panel-texture",
    "frames.rosterCardDefault": "--asset-roster-card-default",
    "frames.rosterCardSelected": "--asset-roster-card-selected",
    "frames.characterSlotDefault": "--asset-slot-frame-default",
    "frames.characterSlotSelected": "--asset-slot-frame-selected",
    "frames.characterNameplate": "--asset-character-nameplate",
    "buttons.selectTrainee": "--asset-button-select-trainee",
    "icons.search": "--asset-icon-search",
  };

  window.siteConfig = {
    theme: {},
    assets: {},
    getAsset(path) {
      return resolvedAssets.get(path) || null;
    },
  };

  function isObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function toKebabCase(value) {
    return value.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
  }

  async function loadJson(path) {
    try {
      const response = await fetch(path);
      if (!response.ok) {
        throw new Error(`Request failed (${response.status}).`);
      }
      const value = await response.json();
      if (!isObject(value)) {
        throw new Error("The configuration must contain a JSON object.");
      }
      return value;
    } catch (error) {
      console.error(`Unable to load ${path}.`, error);
      return {};
    }
  }

  function applyTheme(theme) {
    for (const [section, values] of Object.entries(theme)) {
      if (!isObject(values)) {
        console.warn(`Skipping invalid theme section "${section}".`);
        continue;
      }
      for (const [name, value] of Object.entries(values)) {
        if (typeof value !== "string" || /[{};]/.test(value)) {
          console.warn(`Skipping invalid theme value "${section}.${name}".`);
          continue;
        }
        document.documentElement.style.setProperty(
          `--theme-${toKebabCase(section)}-${toKebabCase(name)}`,
          value
        );
      }
    }

    const themeColor = theme.colors?.page;
    if (typeof themeColor === "string") {
      document.querySelector('meta[name="theme-color"]')?.setAttribute("content", themeColor);
    }
  }

  async function checkImage(path, key) {
    if (typeof path !== "string" || !path.trim()) {
      return null;
    }

    let url;
    try {
      url = new URL(path, document.baseURI);
      if (url.protocol !== "http:" && url.protocol !== "https:") {
        throw new Error("Only HTTP(S) asset paths are supported.");
      }
    } catch (error) {
      console.warn(`Ignoring invalid asset path "${key}".`, error);
      return null;
    }

    try {
      await new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = resolve;
        image.onerror = () => reject(new Error(`Image could not be loaded: ${url.pathname}`));
        image.src = url.href;
      });
      return url.href;
    } catch (error) {
      console.warn(`Ignoring unavailable asset "${key}".`, error);
      return null;
    }
  }

  function flattenAssets(value, parent = "", flattened = []) {
    for (const [key, child] of Object.entries(value)) {
      const path = parent ? `${parent}.${key}` : key;
      if (isObject(child)) {
        flattenAssets(child, path, flattened);
      } else {
        flattened.push([path, child]);
      }
    }
    return flattened;
  }

  async function applyAssets(assets) {
    const flattened = flattenAssets(assets);
    const checks = await Promise.all(flattened.map(async ([key, path]) => [
      key,
      await checkImage(path, key),
    ]));

    for (const [key, url] of checks) {
      if (url) {
        resolvedAssets.set(key, url);
      }
    }

    for (const [key, variable] of Object.entries(cssAssetVariables)) {
      const url = resolvedAssets.get(key);
      if (url) {
        document.documentElement.style.setProperty(variable, `url("${url}")`);
      }
    }

    for (const image of document.querySelectorAll("[data-asset]")) {
      const url = resolvedAssets.get(image.dataset.asset);
      if (!url) {
        image.hidden = true;
        if (image.dataset.asset === "icons.closeModal") {
          image.parentElement.textContent = "X";
        }
        continue;
      }
      image.addEventListener("error", () => {
        image.hidden = true;
        if (image.dataset.asset === "icons.closeModal") {
          image.parentElement.textContent = "X";
        }
        console.warn(`Unable to display configured asset "${image.dataset.asset}".`);
      }, { once: true });
      image.src = url;
    }
  }

  window.siteConfigReady = Promise.all([
    loadJson("config/theme.json"),
    loadJson("config/assets.json"),
  ]).then(async ([theme, assets]) => {
    window.siteConfig.theme = theme;
    window.siteConfig.assets = assets;
    applyTheme(theme);
    await applyAssets(assets);
  });
})();
